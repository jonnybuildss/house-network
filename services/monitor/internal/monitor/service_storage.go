package monitor

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
	"github.com/jonnybuildss/house-network/services/monitor/internal/platform"
	"github.com/jonnybuildss/house-network/services/monitor/internal/storage"
)

type platformInterfaceList = platform.InterfaceInfo

func parseCIDRStrict(s string) (string, string, error) {
	return platform.ParseCIDR(s)
}

// StorageInfo describes local storage health and size for Settings > Storage.
type StorageInfo struct {
	DataDir       string         `json:"dataDir"`
	DBPath        string         `json:"dbPath"`
	BackupDir     string         `json:"backupDir"`
	DBSizeBytes   int64          `json:"dbSizeBytes"`
	SchemaVersion int            `json:"schemaVersion"`
	Integrity     string         `json:"integrity"`
	IntegrityOK   bool           `json:"integrityOk"`
	TableCounts   map[string]int `json:"tableCounts"`
	KeyringStatus string         `json:"keyringStatus"`
	BackupFiles   []BackupFile   `json:"backupFiles"`
}

// BackupFile is a backup present on disk.
type BackupFile struct {
	Name      string `json:"name"`
	SizeBytes int64  `json:"sizeBytes"`
	ModTime   string `json:"modTime"`
}

// BackupDir returns the directory used for database backups.
func (s *Service) BackupDir() string { return filepath.Join(s.cfg.DataDir, "backups") }

// StorageInfo gathers storage diagnostics.
func (s *Service) StorageInfo() StorageInfo {
	info := StorageInfo{
		DataDir:       s.cfg.DataDir,
		DBPath:        s.store.Path(),
		BackupDir:     s.BackupDir(),
		DBSizeBytes:   s.store.DBSizeBytes(),
		SchemaVersion: s.store.SchemaVersion(),
		TableCounts:   s.store.TableCounts(),
		KeyringStatus: "os_keychain",
		Integrity:     "unknown",
		BackupFiles:   []BackupFile{},
	}
	if res, err := s.store.IntegrityCheck(); err == nil {
		info.Integrity = res
		info.IntegrityOK = strings.EqualFold(res, "ok")
	} else {
		info.Integrity = "error: " + err.Error()
	}
	if entries, err := os.ReadDir(s.BackupDir()); err == nil {
		for _, e := range entries {
			if e.IsDir() || !strings.HasSuffix(e.Name(), ".db") {
				continue
			}
			if fi, err := e.Info(); err == nil {
				info.BackupFiles = append(info.BackupFiles, BackupFile{Name: e.Name(), SizeBytes: fi.Size(), ModTime: fi.ModTime().UTC().Format(storage.TimeFormat)})
			}
		}
	}
	// Newest backups first.
	for i := 0; i < len(info.BackupFiles); i++ {
		for j := i + 1; j < len(info.BackupFiles); j++ {
			if info.BackupFiles[j].ModTime > info.BackupFiles[i].ModTime {
				info.BackupFiles[i], info.BackupFiles[j] = info.BackupFiles[j], info.BackupFiles[i]
			}
		}
	}
	if len(info.BackupFiles) > 20 {
		info.BackupFiles = info.BackupFiles[:20]
	}
	return info
}

// BackupDatabase writes a consistent SQLite backup into the backups directory.
func (s *Service) BackupDatabase() (string, error) {
	dir := s.BackupDir()
	stamp := time.Now().UTC().Format("20060102-150405")
	dest := filepath.Join(dir, "house-network-"+stamp+".db")
	if err := s.store.Backup(dest); err != nil {
		return "", err
	}
	s.AddLog("storage", "info", "storage", "Database backup created", "file=backups/"+filepath.Base(dest), "", "")
	return dest, nil
}

// ReadBackup reads a backup file by name, rejecting path traversal.
func (s *Service) ReadBackup(name string) ([]byte, error) {
	base := filepath.Base(name)
	if base != name || !strings.HasSuffix(base, ".db") {
		return nil, errors.New("invalid backup file name")
	}
	data, err := os.ReadFile(filepath.Join(s.BackupDir(), base))
	if err != nil {
		return nil, errors.New("backup file not found")
	}
	return data, nil
}

// RestoreBackup validates an uploaded SQLite backup and replaces the live database.
func (s *Service) RestoreBackup(data []byte) error {
	if len(data) < 512 {
		return errors.New("backup file is empty or too small")
	}
	if len(data) > 2<<30 {
		return errors.New("backup file is too large (limit 2 GB)")
	}
	if !bytes.HasPrefix(data, []byte("SQLite format 3\x00")) {
		return errors.New("file is not a SQLite database backup")
	}
	tmp := filepath.Join(s.cfg.DataDir, "restore-"+strconv.FormatInt(time.Now().UnixNano(), 10)+".db")
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return fmt.Errorf("write temporary backup: %w", err)
	}
	cleanupTmp := true
	defer func() {
		if cleanupTmp {
			_ = os.Remove(tmp)
		}
	}()
	check, err := storage.Open(tmp)
	if err != nil {
		return fmt.Errorf("backup cannot be opened: %v", err)
	}
	if _, err := check.ExportTable("devices"); err != nil {
		check.Close()
		return errors.New("backup does not contain a House Network devices table")
	}
	if _, err := check.ExportTable("network_profiles"); err != nil {
		check.Close()
		return errors.New("backup does not contain House Network network profiles")
	}
	if _, err := check.GetSettings(); err != nil {
		check.Close()
		return errors.New("backup settings are unreadable")
	}
	_ = check.Close()

	s.runtimeMu.Lock()
	defer s.runtimeMu.Unlock()
	s.stopLoops()

	oldPath := s.store.Path()
	_ = s.store.Close()
	safety := oldPath + ".pre-restore"
	_ = os.Remove(safety)
	if err := os.Rename(oldPath, safety); err != nil {
		// Reopen the original database if it cannot be moved.
		s.reopenStore(oldPath)
		s.startLoopsLocked()
		return fmt.Errorf("could not prepare database for restore: %w", err)
	}
	_ = os.Remove(oldPath + "-wal")
	_ = os.Remove(oldPath + "-shm")
	if err := os.Rename(tmp, oldPath); err != nil {
		_ = os.Rename(safety, oldPath)
		s.reopenStore(oldPath)
		s.startLoopsLocked()
		return fmt.Errorf("could not install restored database: %w", err)
	}
	cleanupTmp = false
	newStore, err := storage.Open(oldPath)
	if err != nil {
		_ = os.Remove(oldPath)
		_ = os.Rename(safety, oldPath)
		s.reopenStore(oldPath)
		s.startLoopsLocked()
		return fmt.Errorf("restored database could not be opened: %w", err)
	}
	s.store = newStore
	s.reloadAfterSwap()
	s.startLoopsLocked()
	s.AddLog("storage", "info", "storage", "Database restored from backup", fmt.Sprintf("sizeBytes=%d schemaVersion=%d", len(data), newStore.SchemaVersion()), "", "")
	return nil
}

func (s *Service) reopenStore(path string) {
	if st, err := storage.Open(path); err == nil {
		s.store = st
		s.reloadAfterSwap()
	}
}

// reloadAfterSwap refreshes in-memory state from the current store.
func (s *Service) reloadAfterSwap() {
	if st, err := s.store.GetSettings(); err == nil {
		s.setSettings(st)
	} else {
		s.setSettings(model.DefaultSettings())
	}
	s.pendingMu.Lock()
	s.pendingSamples = nil
	s.sampleCounter = 0
	s.pendingMu.Unlock()
	s.countsMu.Lock()
	s.countsCacheAt = time.Time{}
	s.countsMu.Unlock()
	s.healthMu.Lock()
	s.health = model.HealthSnapshot{TS: storage.Now(), Items: []model.HealthItem{}, Source: "unavailable"}
	s.internetDownSince = time.Time{}
	s.outageCount = 0
	s.healthMu.Unlock()
	s.scanMu.Lock()
	s.scan = model.ScanState{}
	s.scanMu.Unlock()
	s.connMu.Lock()
	s.activeConns = 0
	s.lastConnCount = 0
	s.connMu.Unlock()
	s.routerMu.Lock()
	s.routerRunning = map[string]bool{}
	s.routerLastPoll = map[string]time.Time{}
	s.routerFailCount = map[string]int{}
	s.routerMu.Unlock()
	s.pubMu.Lock()
	s.publicIP = diagnosticsZeroPublicIP()
	s.pubMu.Unlock()
	s.wifiMu.Lock()
	s.wifiResult = model.WifiScanResult{Status: "idle", Networks: []model.WifiNetwork{}}
	if ts, nets, err := s.store.LatestWifiObservations(); err == nil && len(nets) > 0 {
		status := "cached"
		s.wifiResult = model.WifiScanResult{ScannedAt: ts, Source: "os", Status: status, Message: "Cached scan from local storage.", Networks: nets}
		for _, n := range nets {
			if n.Connected {
				s.wifiResult.ConnectedSSID = n.SSID
				break
			}
		}
	}
	s.wifiMu.Unlock()
	s.btMu.Lock()
	s.btResult = model.BluetoothScanResult{Status: "idle", Devices: []model.BluetoothDevice{}, Adapters: []model.BluetoothAdapter{}}
	if devs, err := s.store.ListBluetoothDevices(); err == nil && len(devs) > 0 {
		s.btResult.Devices = devs
		s.btResult.ScannedAt = storage.Now()
	}
	s.btMu.Unlock()
}

func (s *Service) stopLoops() {
	if s.cancel != nil {
		s.cancel()
		s.wg.Wait()
		s.cancel = nil
	}
	s.flushSamples(true)
}

// startLoopsLocked restarts scheduler loops after a store swap. runtimeMu must be held.
func (s *Service) startLoopsLocked() {
	parent := s.parentCtx
	if parent == nil {
		parent = context.Background()
	}
	s.ctx, s.cancel = context.WithCancel(parent)
	s.paused.Store(false)
	s.ResetSchedule()
	s.wg.Add(1)
	go func() {
		defer s.wg.Done()
		s.loop()
	}()
	s.wg.Add(1)
	go func() {
		defer s.wg.Done()
		s.maintain(s.ctx)
	}()
}

// ResetApplication deletes all application data and returns to first-run state.
func (s *Service) ResetApplication() error {
	s.runtimeMu.Lock()
	defer s.runtimeMu.Unlock()
	s.stopLoops()
	if err := s.store.ResetAll(); err != nil {
		s.startLoopsLocked()
		return fmt.Errorf("reset application data: %w", err)
	}
	s.reloadAfterSwap()
	if _, err := s.DiscoverNetworks(s.ctxOrBackground()); err != nil {
		// Not fatal: no active network yet.
		_ = err
	}
	s.ensureLocalHost()
	s.startLoopsLocked()
	s.AddLog("system", "warning", "settings", "Application data reset", "All profiles, devices, history, alerts, and settings were deleted.", "", "")
	return nil
}

// ClearHistoricalData removes measurement history and keeps configuration.
func (s *Service) ClearHistoricalData() error {
	if err := s.store.ClearHistoricalData(); err != nil {
		return err
	}
	s.pendingMu.Lock()
	s.pendingSamples = nil
	s.sampleCounter = 0
	s.pendingMu.Unlock()
	s.invalidateCounts()
	s.AddLog("storage", "warning", "storage", "Historical data deleted", "Traffic, connection, wireless observations, diagnostic results, and speed tests were removed.", "", "")
	return nil
}

// ExportAllData returns a JSON-serializable export of the main tables.
func (s *Service) ExportAllData() (map[string]any, error) {
	return s.store.ExportDataset()
}
