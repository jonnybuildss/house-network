// Package traffic samples interface byte counters to produce measured
// throughput in bits per second and per-interval byte deltas.
package traffic

import (
	"sync"
	"time"

	gnet "github.com/shirou/gopsutil/v4/net"

	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
	"github.com/jonnybuildss/house-network/services/monitor/internal/platform"
	"github.com/jonnybuildss/house-network/services/monitor/internal/storage"
)

type rawCounter struct {
	rxBytes, txBytes, rxPackets, txPackets uint64
}

// Sampler keeps the previous counter snapshot and computes rates.
type Sampler struct {
	mu         sync.Mutex
	prev       map[string]rawCounter
	prevAt     time.Time
	latest     []model.InterfaceLive
	totals     model.TrafficPoint
	lastSample time.Time
	hasSample  bool
}

// NewSampler creates a traffic sampler.
func NewSampler() *Sampler {
	return &Sampler{prev: map[string]rawCounter{}}
}

// Sample reads current interface counters and computes per-interface rates and
// byte deltas since the previous call.
//
// monitored selects which interfaces contribute to totals and stored history.
// When it is empty, all up, non-loopback, non-VPN interfaces are included.
func (s *Sampler) Sample(ifaces []platform.InterfaceInfo, monitored map[string]bool) ([]model.InterfaceLive, model.TrafficPoint, []storage.TrafficSampleRow, bool) {
	counters, err := gnet.IOCounters(true)
	if err != nil {
		return nil, model.TrafficPoint{}, nil, false
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	now := time.Now().UTC()
	dt := now.Sub(s.prevAt).Seconds()
	if s.prevAt.IsZero() {
		dt = 0
	}
	infoByName := make(map[string]platform.InterfaceInfo, len(ifaces))
	for _, info := range ifaces {
		infoByName[info.Name] = info
	}

	nextPrev := make(map[string]rawCounter, len(counters))
	live := make([]model.InterfaceLive, 0, len(counters))
	totals := model.TrafficPoint{TS: storage.FormatTime(now)}
	rows := []storage.TrafficSampleRow{}
	var totalRxPPS, totalTxPPS float64

	for _, c := range counters {
		info, known := infoByName[c.Name]
		if info.Loopback || isLoopbackName(c.Name) {
			continue
		}
		if known && !info.Up {
			continue
		}
		cur := rawCounter{rxBytes: c.BytesRecv, txBytes: c.BytesSent, rxPackets: c.PacketsRecv, txPackets: c.PacketsSent}
		nextPrev[c.Name] = cur
		var dRx, dTx, dRxP, dTxP uint64
		if p, ok := s.prev[c.Name]; ok && dt > 0 {
			if cur.rxBytes >= p.rxBytes {
				dRx = cur.rxBytes - p.rxBytes
			}
			if cur.txBytes >= p.txBytes {
				dTx = cur.txBytes - p.txBytes
			}
			if cur.rxPackets >= p.rxPackets {
				dRxP = cur.rxPackets - p.rxPackets
			}
			if cur.txPackets >= p.txPackets {
				dTxP = cur.txPackets - p.txPackets
			}
		}
		var rxBps, txBps float64
		if dt > 0 {
			rxBps = float64(dRx) * 8 / dt
			txBps = float64(dTx) * 8 / dt
		}
		selected := false
		if len(monitored) > 0 {
			selected = monitored[c.Name]
		} else if !known {
			selected = false
		} else {
			selected = info.Up && !info.Loopback && !info.IsVPN
		}
		if known && info.IsVPN {
			selected = false
		}
		item := model.InterfaceLive{
			Name:        c.Name,
			RxBps:       rxBps,
			TxBps:       txBps,
			RxBytes:     c.BytesRecv,
			TxBytes:     c.BytesSent,
			RxPackets:   c.PacketsRecv,
			TxPackets:   c.PacketsSent,
			Up:          true,
			IsWireless:  info.IsWireless,
			SSID:        info.SSID,
			IPv4:        info.IPv4,
			Subnet:      info.Subnet,
			IsDefault:   info.IsDefault,
			IsMonitored: selected,
			Source:      "measured",
		}
		if known {
			item.Up = info.Up
		}
		live = append(live, item)

		if selected {
			totals.RxBps += rxBps
			totals.TxBps += txBps
			totals.RxBytes += dRx
			totals.TxBytes += dTx
			if dt > 0 {
				totalRxPPS += float64(dRxP) / dt
				totalTxPPS += float64(dTxP) / dt
			}
			rows = append(rows, storage.TrafficSampleRow{
				TS:        storage.FormatTime(now),
				Interface: c.Name,
				RxBps:     rxBps,
				TxBps:     txBps,
				RxBytes:   dRx,
				TxBytes:   dTx,
				RxPackets: dRxP,
				TxPackets: dTxP,
			})
		}
	}
	_ = totalRxPPS
	_ = totalTxPPS
	s.prev = nextPrev
	s.prevAt = now
	s.latest = live
	s.totals = totals
	s.lastSample = now
	first := !s.hasSample
	s.hasSample = true
	if first {
		// No previous counters: rates are not measurable yet.
		return live, totals, rows, true
	}
	return live, totals, rows, true
}

// Last returns the most recent live snapshot.
func (s *Sampler) Last() ([]model.InterfaceLive, model.TrafficPoint, time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]model.InterfaceLive, len(s.latest))
	copy(out, s.latest)
	return out, s.totals, s.lastSample
}

func isLoopbackName(name string) bool {
	switch name {
	case "lo", "lo0":
		return true
	}
	return false
}
