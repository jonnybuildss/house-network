package storage

import (
	"database/sql"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
)

// TrafficSampleRow is one raw per-interface traffic sample.
type TrafficSampleRow struct {
	TS        string
	Interface string
	RxBps     float64
	TxBps     float64
	RxBytes   uint64
	TxBytes   uint64
	RxPackets uint64
	TxPackets uint64
}

// InsertTrafficSamples stores a batch of raw samples in one transaction.
func (s *Store) InsertTrafficSamples(samples []TrafficSampleRow) error {
	if len(samples) == 0 {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	stmt, err := tx.Prepare(`INSERT INTO traffic_samples(ts, interface, rx_bps, tx_bps, rx_bytes, tx_bytes, rx_packets, tx_packets) VALUES(?,?,?,?,?,?,?,?)`)
	if err != nil {
		tx.Rollback()
		return err
	}
	defer stmt.Close()
	for _, r := range samples {
		if _, err := stmt.Exec(r.TS, r.Interface, r.RxBps, r.TxBps, r.RxBytes, r.TxBytes, r.RxPackets, r.TxPackets); err != nil {
			tx.Rollback()
			return err
		}
	}
	return tx.Commit()
}

// ResolutionForSpan picks the storage resolution for a requested time span.
func ResolutionForSpan(d time.Duration) string {
	switch {
	case d <= 24*time.Hour:
		return "raw"
	case d <= 4*24*time.Hour:
		return "minute"
	case d <= 100*24*time.Hour:
		return "hour"
	default:
		return "day"
	}
}

// QueryTrafficSeries returns throughput points for a resolution and range.
// When iface is empty, values are summed across all interfaces.
func (s *Store) QueryTrafficSeries(resolution, from, to, iface string, maxPoints int) ([]model.TrafficPoint, error) {
	if maxPoints <= 0 {
		maxPoints = 180
	}
	points := []model.TrafficPoint{}
	switch resolution {
	case "raw":
		query := `SELECT ts, rx_bps, tx_bps, rx_bytes, tx_bytes FROM traffic_samples WHERE ts >= ? AND ts <= ?`
		args := []any{from, to}
		if iface != "" {
			query += " AND interface = ?"
			args = append(args, iface)
		}
		query += " ORDER BY ts ASC"
		rows, err := s.db.Query(query, args...)
		if err != nil {
			return points, err
		}
		defer rows.Close()
		for rows.Next() {
			var p model.TrafficPoint
			if err := rows.Scan(&p.TS, &p.RxBps, &p.TxBps, &p.RxBytes, &p.TxBytes); err != nil {
				return points, err
			}
			points = append(points, p)
		}
		if err := rows.Err(); err != nil {
			return points, err
		}
		return downsample(points, maxPoints), nil
	default:
		var b strings.Builder
		args := []any{resolution, from, to}
		b.WriteString(`SELECT bucket, COALESCE(SUM(rx_bps_avg * samples) / NULLIF(SUM(samples), 0), 0), COALESCE(SUM(tx_bps_avg * samples) / NULLIF(SUM(samples), 0), 0), SUM(rx_bytes), SUM(tx_bytes) FROM traffic_rollups WHERE resolution = ? AND bucket >= ? AND bucket <= ?`)
		if iface != "" {
			b.WriteString(" AND interface = ?")
			args = append(args, iface)
		}
		b.WriteString(" GROUP BY bucket ORDER BY bucket ASC")
		rows, err := s.db.Query(b.String(), args...)
		if err != nil {
			return points, err
		}
		defer rows.Close()
		for rows.Next() {
			var p model.TrafficPoint
			var rx, tx sql.NullFloat64
			var rxB, txB sql.NullInt64
			if err := rows.Scan(&p.TS, &rx, &tx, &rxB, &txB); err != nil {
				return points, err
			}
			p.RxBps = rx.Float64
			p.TxBps = tx.Float64
			if rxB.Int64 > 0 {
				p.RxBytes = uint64(rxB.Int64)
			}
			if txB.Int64 > 0 {
				p.TxBytes = uint64(txB.Int64)
			}
			points = append(points, p)
		}
		if err := rows.Err(); err != nil {
			return points, err
		}
		return downsample(points, maxPoints), nil
	}
}

func downsample(points []model.TrafficPoint, maxPoints int) []model.TrafficPoint {
	if len(points) <= maxPoints || maxPoints < 2 {
		return points
	}
	groupSize := int(math.Ceil(float64(len(points)) / float64(maxPoints)))
	out := make([]model.TrafficPoint, 0, maxPoints)
	for i := 0; i < len(points); i += groupSize {
		end := i + groupSize
		if end > len(points) {
			end = len(points)
		}
		var rx, tx float64
		var rxB, txB uint64
		for _, p := range points[i:end] {
			rx += p.RxBps
			tx += p.TxBps
			rxB += p.RxBytes
			txB += p.TxBytes
		}
		n := float64(end - i)
		mid := points[(i+end)/2]
		out = append(out, model.TrafficPoint{TS: mid.TS, RxBps: rx / n, TxBps: tx / n, RxBytes: rxB, TxBytes: txB})
	}
	return out
}

// QueryTrafficSummary aggregates throughput statistics for a resolution and range.
func (s *Store) QueryTrafficSummary(resolution, from, to, iface string) (model.TrafficSummary, error) {
	out := model.TrafficSummary{Range: "", Resolution: resolution, Interface: iface, Source: "measured"}
	switch resolution {
	case "raw":
		query := `SELECT COALESCE(AVG(rx_bps),0), COALESCE(AVG(tx_bps),0), COALESCE(MAX(rx_bps),0), COALESCE(MAX(tx_bps),0),
			COALESCE(SUM(rx_bytes),0), COALESCE(SUM(tx_bytes),0), COALESCE(SUM(rx_packets),0), COALESCE(SUM(tx_packets),0),
			COUNT(*), COALESCE(MAX(ts),'') FROM traffic_samples WHERE ts >= ? AND ts <= ?`
		args := []any{from, to}
		if iface != "" {
			query += " AND interface = ?"
			args = append(args, iface)
		}
		var sumRx, sumTx, sumRxP, sumTxP, cnt sql.NullInt64
		var avgRx, avgTx, peakRx, peakTx sql.NullFloat64
		var lastTS sql.NullString
		if err := s.db.QueryRow(query, args...).Scan(&avgRx, &avgTx, &peakRx, &peakTx, &sumRx, &sumTx, &sumRxP, &sumTxP, &cnt, &lastTS); err != nil {
			return out, err
		}
		out.AvgRxBps = avgRx.Float64
		out.AvgTxBps = avgTx.Float64
		out.PeakRxBps = peakRx.Float64
		out.PeakTxBps = peakTx.Float64
		out.TotalRxBytes = uint64(sumRx.Int64)
		out.TotalTxBytes = uint64(sumTx.Int64)
		out.RxPackets = uint64(sumRxP.Int64)
		out.TxPackets = uint64(sumTxP.Int64)
		out.Samples = int(cnt.Int64)
		out.LastSampleAt = lastTS.String
	default:
		var b strings.Builder
		args := []any{resolution, from, to}
		b.WriteString(`SELECT COALESCE(SUM(rx_bps_avg * samples) / NULLIF(SUM(samples), 0), 0), COALESCE(SUM(tx_bps_avg * samples) / NULLIF(SUM(samples), 0), 0),
			COALESCE(MAX(rx_bps_max), 0), COALESCE(MAX(tx_bps_max), 0), COALESCE(SUM(rx_bytes), 0), COALESCE(SUM(tx_bytes), 0),
			COALESCE(SUM(rx_packets), 0), COALESCE(SUM(tx_packets), 0), COALESCE(SUM(samples), 0), COALESCE(MAX(bucket), '')
			FROM traffic_rollups WHERE resolution = ? AND bucket >= ? AND bucket <= ?`)
		if iface != "" {
			b.WriteString(" AND interface = ?")
			args = append(args, iface)
		}
		var sumRx, sumTx, sumRxP, sumTxP, cnt sql.NullInt64
		var avgRx, avgTx, peakRx, peakTx sql.NullFloat64
		var lastTS sql.NullString
		if err := s.db.QueryRow(b.String(), args...).Scan(&avgRx, &avgTx, &peakRx, &peakTx, &sumRx, &sumTx, &sumRxP, &sumTxP, &cnt, &lastTS); err != nil {
			return out, err
		}
		out.AvgRxBps = avgRx.Float64
		out.AvgTxBps = avgTx.Float64
		out.PeakRxBps = peakRx.Float64
		out.PeakTxBps = peakTx.Float64
		out.TotalRxBytes = uint64(sumRx.Int64)
		out.TotalTxBytes = uint64(sumTx.Int64)
		out.RxPackets = uint64(sumRxP.Int64)
		out.TxPackets = uint64(sumTxP.Int64)
		out.Samples = int(cnt.Int64)
		out.LastSampleAt = lastTS.String
	}
	out.Available = out.Samples > 0
	return out, nil
}

// QueryTrafficByInterface returns per-interface aggregation for a range.
func (s *Store) QueryTrafficByInterface(resolution, from, to string) ([]model.InterfaceTrafficSummary, error) {
	out := []model.InterfaceTrafficSummary{}
	switch resolution {
	case "raw":
		rows, err := s.db.Query(`SELECT interface, COALESCE(SUM(rx_bytes),0), COALESCE(SUM(tx_bytes),0), COALESCE(AVG(rx_bps),0), COALESCE(AVG(tx_bps),0), COALESCE(MAX(rx_bps),0), COALESCE(MAX(tx_bps),0)
			FROM traffic_samples WHERE ts >= ? AND ts <= ? GROUP BY interface ORDER BY SUM(rx_bytes) + SUM(tx_bytes) DESC`, from, to)
		if err != nil {
			return out, err
		}
		defer rows.Close()
		for rows.Next() {
			var r model.InterfaceTrafficSummary
			if err := rows.Scan(&r.Interface, &r.RxBytes, &r.TxBytes, &r.AvgRxBps, &r.AvgTxBps, &r.PeakRxBps, &r.PeakTxBps); err != nil {
				return out, err
			}
			r.Source = "measured"
			out = append(out, r)
		}
		return out, rows.Err()
	default:
		rows, err := s.db.Query(`SELECT interface, COALESCE(SUM(rx_bytes),0), COALESCE(SUM(tx_bytes),0),
			COALESCE(SUM(rx_bps_avg * samples) / NULLIF(SUM(samples), 0), 0), COALESCE(SUM(tx_bps_avg * samples) / NULLIF(SUM(samples), 0), 0),
			COALESCE(MAX(rx_bps_max), 0), COALESCE(MAX(tx_bps_max), 0)
			FROM traffic_rollups WHERE resolution = ? AND bucket >= ? AND bucket <= ? GROUP BY interface ORDER BY SUM(rx_bytes) + SUM(tx_bytes) DESC`, resolution, from, to)
		if err != nil {
			return out, err
		}
		defer rows.Close()
		for rows.Next() {
			var r model.InterfaceTrafficSummary
			if err := rows.Scan(&r.Interface, &r.RxBytes, &r.TxBytes, &r.AvgRxBps, &r.AvgTxBps, &r.PeakRxBps, &r.PeakTxBps); err != nil {
				return out, err
			}
			r.Source = "measured"
			out = append(out, r)
		}
		return out, rows.Err()
	}
}

// RollupTraffic aggregates raw samples into minute, hour, and day rollups.
// Only complete buckets are written so the current bucket is never frozen.
func (s *Store) RollupTraffic(now time.Time, rawStart, minuteStart, hourStart time.Time) error {
	now = now.UTC()
	currentMinute := now.Truncate(time.Minute)
	currentHour := now.Truncate(time.Hour)
	currentDay := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)

	s.mu.Lock()
	defer s.mu.Unlock()

	// minute rollups from raw samples
	if err := s.rollupFromRaw(currentMinute, rawStart); err != nil {
		return err
	}
	// hour rollups from minute rollups
	if err := s.rollupFromRollup("minute", "hour", currentHour, minuteStart, 13); err != nil {
		return err
	}
	// day rollups from hour rollups
	return s.rollupFromRollup("hour", "day", currentDay, hourStart, 10)
}

func (s *Store) rollupFromRaw(before, from time.Time) error {
	rows, err := s.db.Query(`SELECT substr(ts, 1, 16) || ':00.000Z' AS bucket, interface,
		AVG(rx_bps), AVG(tx_bps), MAX(rx_bps), MAX(tx_bps), SUM(rx_bytes), SUM(tx_bytes), SUM(rx_packets), SUM(tx_packets), COUNT(*)
		FROM traffic_samples WHERE ts >= ? AND ts < ? GROUP BY bucket, interface`, FormatTime(from), FormatTime(before))
	if err != nil {
		return fmt.Errorf("minute rollup query: %w", err)
	}
	type row struct {
		bucket, iface                                   string
		avgRx, avgTx, maxRx, maxTx                      float64
		rxBytes, txBytes, rxPackets, txPackets, samples int64
	}
	var rowsData []row
	for rows.Next() {
		var r row
		if err := rows.Scan(&r.bucket, &r.iface, &r.avgRx, &r.avgTx, &r.maxRx, &r.maxTx, &r.rxBytes, &r.txBytes, &r.rxPackets, &r.txPackets, &r.samples); err != nil {
			rows.Close()
			return err
		}
		rowsData = append(rowsData, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	stmt, err := tx.Prepare(`INSERT INTO traffic_rollups(resolution, bucket, interface, rx_bps_avg, tx_bps_avg, rx_bps_max, tx_bps_max, rx_bytes, tx_bytes, rx_packets, tx_packets, samples)
		VALUES('minute',?,?,?,?,?,?,?,?,?,?,?)
		ON CONFLICT(resolution, bucket, interface) DO UPDATE SET rx_bps_avg=excluded.rx_bps_avg, tx_bps_avg=excluded.tx_bps_avg,
			rx_bps_max=excluded.rx_bps_max, tx_bps_max=excluded.tx_bps_max, rx_bytes=excluded.rx_bytes, tx_bytes=excluded.tx_bytes,
			rx_packets=excluded.rx_packets, tx_packets=excluded.tx_packets, samples=excluded.samples`)
	if err != nil {
		tx.Rollback()
		return err
	}
	defer stmt.Close()
	for _, r := range rowsData {
		if _, err := stmt.Exec(r.bucket, r.iface, r.avgRx, r.avgTx, r.maxRx, r.maxTx, r.rxBytes, r.txBytes, r.rxPackets, r.txPackets, r.samples); err != nil {
			tx.Rollback()
			return err
		}
	}
	return tx.Commit()
}

func (s *Store) rollupFromRollup(srcRes, dstRes string, before, from time.Time, bucketLen int) error {
	// substring bucket to the coarser resolution and append the canonical suffix
	suffix := ":00.000Z"
	if dstRes == "day" {
		suffix = "T00:00:00.000Z"
	}
	cut := FormatTime(before)
	// Compare truncated bucket against the cut string by using substr comparison.
	query := fmt.Sprintf(`SELECT substr(bucket, 1, %d) || ? AS nb, interface,
		SUM(rx_bps_avg * samples) / SUM(samples), SUM(tx_bps_avg * samples) / SUM(samples), MAX(rx_bps_max), MAX(tx_bps_max),
		SUM(rx_bytes), SUM(tx_bytes), SUM(rx_packets), SUM(tx_packets), SUM(samples)
		FROM traffic_rollups WHERE resolution = ? AND bucket >= ? AND substr(bucket, 1, %d) || ? < ?
		GROUP BY nb, interface`, bucketLen, bucketLen)
	rows, err := s.db.Query(query, suffix, srcRes, FormatTime(from), suffix, cut)
	if err != nil {
		return fmt.Errorf("%s rollup query: %w", dstRes, err)
	}
	type row struct {
		bucket, iface                                   string
		avgRx, avgTx, maxRx, maxTx                      float64
		rxBytes, txBytes, rxPackets, txPackets, samples int64
	}
	var rowsData []row
	for rows.Next() {
		var r row
		if err := rows.Scan(&r.bucket, &r.iface, &r.avgRx, &r.avgTx, &r.maxRx, &r.maxTx, &r.rxBytes, &r.txBytes, &r.rxPackets, &r.txPackets, &r.samples); err != nil {
			rows.Close()
			return err
		}
		rowsData = append(rowsData, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	stmt, err := tx.Prepare(`INSERT INTO traffic_rollups(resolution, bucket, interface, rx_bps_avg, tx_bps_avg, rx_bps_max, tx_bps_max, rx_bytes, tx_bytes, rx_packets, tx_packets, samples)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
		ON CONFLICT(resolution, bucket, interface) DO UPDATE SET rx_bps_avg=excluded.rx_bps_avg, tx_bps_avg=excluded.tx_bps_avg,
			rx_bps_max=excluded.rx_bps_max, tx_bps_max=excluded.tx_bps_max, rx_bytes=excluded.rx_bytes, tx_bytes=excluded.tx_bytes,
			rx_packets=excluded.rx_packets, tx_packets=excluded.tx_packets, samples=excluded.samples`)
	if err != nil {
		tx.Rollback()
		return err
	}
	defer stmt.Close()
	for _, r := range rowsData {
		if _, err := stmt.Exec(dstRes, r.bucket, r.iface, r.avgRx, r.avgTx, r.maxRx, r.maxTx, r.rxBytes, r.txBytes, r.rxPackets, r.txPackets, r.samples); err != nil {
			tx.Rollback()
			return err
		}
	}
	return tx.Commit()
}

// PruneTraffic removes data older than the configured retention windows.
func (s *Store) PruneTraffic(rawBefore, minuteBefore, hourBefore, dayBefore string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	stmts := []struct {
		q    string
		args []any
	}{
		{"DELETE FROM traffic_samples WHERE ts < ?", []any{rawBefore}},
		{"DELETE FROM traffic_rollups WHERE resolution = 'minute' AND bucket < ?", []any{minuteBefore}},
		{"DELETE FROM traffic_rollups WHERE resolution = 'hour' AND bucket < ?", []any{hourBefore}},
		{"DELETE FROM traffic_rollups WHERE resolution = 'day' AND bucket < ?", []any{dayBefore}},
	}
	for _, st := range stmts {
		if _, err := s.db.Exec(st.q, st.args...); err != nil {
			return err
		}
	}
	return nil
}

// AddHealthCheck stores one health probe measurement.
func (s *Store) AddHealthCheck(kind, target string, success bool, latencyMs, lossPct *float64) error {
	_, err := s.db.Exec("INSERT INTO health_checks(ts, target, kind, success, latency_ms, loss_pct) VALUES(?,?,?,?,?,?)",
		Now(), target, kind, b2i(success), floatPtrArg(latencyMs), floatPtrArg(lossPct))
	return err
}

// HealthPoints returns recent health check history from the internet probes.
func (s *Store) HealthPoints(since string) ([]model.HealthPoint, error) {
	rows, err := s.db.Query(`SELECT ts, success, latency_ms, loss_pct FROM health_checks WHERE kind = 'internet' AND ts >= ? ORDER BY ts ASC`, since)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.HealthPoint{}
	for rows.Next() {
		var p model.HealthPoint
		var success int
		var lat, loss sql.NullFloat64
		if err := rows.Scan(&p.TS, &success, &lat, &loss); err != nil {
			return nil, err
		}
		up := success != 0
		p.InternetUp = &up
		p.LatencyMs = nullFloat(lat)
		p.LossPct = nullFloat(loss)
		out = append(out, p)
	}
	return out, rows.Err()
}

// DataUsageByPeriod aggregates hourly traffic totals across all interfaces.
type UsagePoint struct {
	Bucket    string  `json:"bucket"`
	RxBytes   uint64  `json:"rxBytes"`
	TxBytes   uint64  `json:"txBytes"`
	AvgRxBps  float64 `json:"avgRxBps"`
	AvgTxBps  float64 `json:"avgTxBps"`
	PeakRxBps float64 `json:"peakRxBps"`
	PeakTxBps float64 `json:"peakTxBps"`
}

// TrafficSince sums measured byte deltas since a timestamp from raw samples.
func (s *Store) TrafficSince(since string) (rxBytes, txBytes uint64, err error) {
	var rx, tx sql.NullInt64
	err = s.db.QueryRow(`SELECT COALESCE(SUM(rx_bytes),0), COALESCE(SUM(tx_bytes),0) FROM traffic_samples WHERE ts >= ?`, since).Scan(&rx, &tx)
	return uint64(rx.Int64), uint64(tx.Int64), err
}

// QueryUsage returns aggregated traffic per bucket for a resolution.
func (s *Store) QueryUsage(resolution, from, to string) ([]UsagePoint, error) {
	out := []UsagePoint{}
	rows, err := s.db.Query(`SELECT bucket, COALESCE(SUM(rx_bytes),0), COALESCE(SUM(tx_bytes),0),
		COALESCE(SUM(rx_bps_avg * samples) / NULLIF(SUM(samples), 0), 0), COALESCE(SUM(tx_bps_avg * samples) / NULLIF(SUM(samples), 0), 0),
		COALESCE(MAX(rx_bps_max),0), COALESCE(MAX(tx_bps_max),0)
		FROM traffic_rollups WHERE resolution = ? AND bucket >= ? AND bucket <= ? GROUP BY bucket ORDER BY bucket ASC`, resolution, from, to)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var p UsagePoint
		var rx, tx sql.NullInt64
		if err := rows.Scan(&p.Bucket, &rx, &tx, &p.AvgRxBps, &p.AvgTxBps, &p.PeakRxBps, &p.PeakTxBps); err != nil {
			return out, err
		}
		p.RxBytes = uint64(rx.Int64)
		p.TxBytes = uint64(tx.Int64)
		out = append(out, p)
	}
	return out, rows.Err()
}
