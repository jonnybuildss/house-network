package monitor

import (
	"errors"
	"fmt"
	"net"
	"regexp"
	"strings"

	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
	"github.com/jonnybuildss/house-network/services/monitor/internal/oui"
	"github.com/jonnybuildss/house-network/services/monitor/internal/platform"
	"github.com/jonnybuildss/house-network/services/monitor/internal/storage"
)

var hexColorRe = regexp.MustCompile(`^#[0-9A-Fa-f]{6}$`)

// NetworkPatch holds optional changes to a network profile.
type NetworkPatch struct {
	Name              *string   `json:"name"`
	Kind              *string   `json:"kind"`
	SSID              *string   `json:"ssid"`
	BSSID             *string   `json:"bssid"`
	Gateway           *string   `json:"gateway"`
	Subnet            *string   `json:"subnet"`
	DNS               *[]string `json:"dns"`
	Interface         *string   `json:"interface"`
	ConnectionType    *string   `json:"connectionType"`
	Security          *string   `json:"security"`
	Icon              *string   `json:"icon"`
	Color             *string   `json:"color"`
	Monitored         *bool     `json:"monitored"`
	AuthorizedSubnets *[]string `json:"authorizedSubnets"`
	RouterID          *string   `json:"routerId"`
	IsActive          *bool     `json:"isActive"`
}

func validKind(k string) bool {
	switch k {
	case "primary", "guest", "ethernet", "mesh", "vlan", "iot":
		return true
	}
	return false
}

func validIcon(i string) bool {
	switch i {
	case "wifi", "cable", "shield", "mesh", "vlan", "guest", "iot", "server", "star":
		return true
	}
	return false
}

func (s *Service) validateNetworkProfile(p *model.NetworkProfile) error {
	p.Name = strings.TrimSpace(p.Name)
	if p.Name == "" || len(p.Name) > 80 {
		return errors.New("network name must be 1-80 characters")
	}
	if p.Kind == "" {
		p.Kind = "primary"
	}
	if !validKind(p.Kind) {
		return errors.New("network kind must be primary, guest, ethernet, mesh, vlan, or iot")
	}
	if p.Icon == "" {
		p.Icon = "wifi"
	}
	if !validIcon(p.Icon) {
		return errors.New("unsupported icon")
	}
	if p.Color == "" {
		p.Color = "#00E6A0"
	}
	if !hexColorRe.MatchString(p.Color) {
		return errors.New("color must be a hex value like #00E6A0")
	}
	if p.Gateway != "" && net.ParseIP(strings.TrimSpace(p.Gateway)) == nil {
		return errors.New("gateway must be an IP address")
	}
	if p.Subnet != "" {
		cidr, mask, err := platform.ParseCIDR(p.Subnet)
		if err != nil {
			return errors.New("subnet must be in CIDR notation, for example 192.168.1.0/24")
		}
		if !isPrivateCIDR(cidr) {
			return errors.New("subnet must be a private, loopback, or link-local range")
		}
		p.Subnet = cidr
		p.SubnetMask = mask
		p.CIDR = cidr
	}
	if len(p.DNS) > 6 {
		p.DNS = p.DNS[:6]
	}
	for _, d := range p.DNS {
		if net.ParseIP(strings.TrimSpace(d)) == nil {
			return fmt.Errorf("DNS server %q is not a valid IP address", d)
		}
	}
	if p.BSSID != "" {
		norm := oui.NormalizeMAC(p.BSSID)
		if norm == "" {
			return errors.New("BSSID must be a MAC address")
		}
		p.BSSID = norm
	}
	if p.Interface != "" {
		found := false
		for _, i := range s.Interfaces() {
			if i.Name == p.Interface {
				found = true
				break
			}
		}
		if !found {
			return fmt.Errorf("interface %q was not found on this computer", p.Interface)
		}
	}
	if p.RouterID != "" {
		if _, err := s.store.GetRouterIntegration(p.RouterID); err != nil {
			return errors.New("router integration not found")
		}
	}
	subs, err := normalizeAuthorizedSubnets(p.AuthorizedSubnets)
	if err != nil {
		return err
	}
	p.AuthorizedSubnets = subs
	if p.DNS == nil {
		p.DNS = []string{}
	}
	if p.ConnectionType == "" {
		p.ConnectionType = "unknown"
	}
	return nil
}

func isPrivateCIDR(cidr string) bool {
	_, ipNet, err := net.ParseCIDR(cidr)
	if err != nil {
		return false
	}
	ip := ipNet.IP
	return ip.IsPrivate() || ip.IsLoopback() || ip.IsLinkLocalUnicast()
}

// SaveNetworkProfile creates a new validated network profile.
func (s *Service) SaveNetworkProfile(in model.NetworkProfile) (model.NetworkProfile, error) {
	in.ID = ""
	in.Detected = false
	if err := s.validateNetworkProfile(&in); err != nil {
		return in, err
	}
	in.ID = storage.NewID("net")
	saved, err := s.store.SaveNetwork(in)
	if err != nil {
		return saved, err
	}
	if saved.IsActive {
		if err := s.store.SetActiveNetwork(saved.ID); err == nil {
			st := s.Settings()
			st.ActiveNetworkId = saved.ID
			if st2, err := s.store.SaveSettings(st); err == nil {
				s.setSettings(st2)
			}
			s.ensureLocalHost()
		}
	}
	s.AddLog("network", "info", "networks", "Network profile created: "+saved.Name, "id="+saved.ID+" subnet="+saved.Subnet, "", saved.ID)
	s.hub.Publish("networks", map[string]any{"created": saved.ID})
	return saved, nil
}

// UpdateNetworkProfile applies a validated patch to an existing profile.
func (s *Service) UpdateNetworkProfile(id string, patch NetworkPatch) (model.NetworkProfile, error) {
	p, err := s.store.GetNetwork(id)
	if err != nil {
		return p, err
	}
	if patch.Name != nil {
		p.Name = *patch.Name
	}
	if patch.Kind != nil {
		p.Kind = *patch.Kind
	}
	if patch.SSID != nil {
		p.SSID = strings.TrimSpace(*patch.SSID)
		if len(p.SSID) > 64 {
			return p, errors.New("SSID must be 64 characters or fewer")
		}
	}
	if patch.BSSID != nil {
		p.BSSID = *patch.BSSID
	}
	if patch.Gateway != nil {
		p.Gateway = strings.TrimSpace(*patch.Gateway)
	}
	if patch.Subnet != nil {
		p.Subnet = strings.TrimSpace(*patch.Subnet)
		if p.Subnet == "" {
			p.CIDR = ""
			p.SubnetMask = ""
		}
	}
	if patch.DNS != nil {
		p.DNS = *patch.DNS
	}
	if patch.Interface != nil {
		p.Interface = strings.TrimSpace(*patch.Interface)
	}
	if patch.ConnectionType != nil {
		p.ConnectionType = *patch.ConnectionType
	}
	if patch.Security != nil {
		p.Security = *patch.Security
	}
	if patch.Icon != nil {
		p.Icon = *patch.Icon
	}
	if patch.Color != nil {
		p.Color = *patch.Color
	}
	if patch.Monitored != nil {
		p.Monitored = *patch.Monitored
	}
	if patch.AuthorizedSubnets != nil {
		p.AuthorizedSubnets = *patch.AuthorizedSubnets
	}
	if patch.RouterID != nil {
		p.RouterID = strings.TrimSpace(*patch.RouterID)
	}
	if err := s.validateNetworkProfile(&p); err != nil {
		return p, err
	}
	saved, err := s.store.SaveNetwork(p)
	if err != nil {
		return saved, err
	}
	if patch.IsActive != nil && *patch.IsActive {
		_ = s.store.SetActiveNetwork(saved.ID)
		st := s.Settings()
		st.ActiveNetworkId = saved.ID
		if st2, serr := s.store.SaveSettings(st); serr == nil {
			s.setSettings(st2)
		}
		s.ensureLocalHost()
	}
	s.AddLog("network", "info", "networks", "Network profile updated: "+saved.Name, "id="+saved.ID, "", saved.ID)
	s.hub.Publish("networks", map[string]any{"updated": saved.ID})
	return saved, nil
}

// NetworksEnriched returns profiles with connected status and device counts.
func (s *Service) NetworksEnriched() []model.NetworkProfile {
	nets, err := s.store.ListNetworks()
	if err != nil || nets == nil {
		return []model.NetworkProfile{}
	}
	counts := s.store.DeviceCountsByNetwork()
	ifaceBySubnet := map[string]bool{}
	for _, i := range s.Interfaces() {
		if i.Up && !i.Loopback && i.Subnet != "" {
			ifaceBySubnet[i.Name+"|"+i.Subnet] = true
		}
	}
	for i := range nets {
		nets[i].DeviceCount = counts[nets[i].ID]
		nets[i].CIDR = nets[i].Subnet
		nets[i].Connected = nets[i].Interface != "" && nets[i].Subnet != "" && ifaceBySubnet[nets[i].Interface+"|"+nets[i].Subnet]
		if nets[i].DNS == nil {
			nets[i].DNS = []string{}
		}
		if nets[i].AuthorizedSubnets == nil {
			nets[i].AuthorizedSubnets = []string{}
		}
	}
	return nets
}
