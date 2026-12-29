// Package events provides a small in-process publish/subscribe hub used to fan
// out real-time updates to connected clients over Server-Sent Events.
package events

import (
	"encoding/json"
	"sync"
	"time"
)

// Event is a typed real-time message.
type Event struct {
	Type string
	Data json.RawMessage
}

// Hub fans out events to subscribers. Slow subscribers miss events instead of
// blocking monitoring loops.
type Hub struct {
	mu   sync.RWMutex
	subs map[chan Event]struct{}
}

// NewHub creates an empty hub.
func NewHub() *Hub {
	return &Hub{subs: make(map[chan Event]struct{})}
}

// Subscribe registers a subscriber. The returned cancel function must be called
// to release resources.
func (h *Hub) Subscribe() (<-chan Event, func()) {
	ch := make(chan Event, 64)
	h.mu.Lock()
	h.subs[ch] = struct{}{}
	h.mu.Unlock()
	cancel := func() {
		h.mu.Lock()
		if _, ok := h.subs[ch]; ok {
			delete(h.subs, ch)
			close(ch)
		}
		h.mu.Unlock()
	}
	return ch, cancel
}

// Publish sends an event to all subscribers. The payload is marshalled once.
func (h *Hub) Publish(eventType string, payload any) {
	data, err := json.Marshal(payload)
	if err != nil {
		return
	}
	ev := Event{Type: eventType, Data: data}

	h.mu.RLock()
	defer h.mu.RUnlock()
	for ch := range h.subs {
		select {
		case ch <- ev:
		default:
			// Subscriber is slow; skip this event. Clients recover on the next tick.
		}
	}
}

// SubscriberCount returns the number of active subscribers.
func (h *Hub) SubscriberCount() int {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return len(h.subs)
}

// Now returns the current UTC time formatted for the API.
func Now() string {
	return time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
}
