package events

import (
	"sync"
)

// Broker fans out sync invalidation events per user pubkey for optional SSE clients.
type Broker struct {
	mu   sync.RWMutex
	subs map[string]map[chan string]struct{}
}

func NewBroker() *Broker {
	return &Broker{subs: make(map[string]map[chan string]struct{})}
}

func (b *Broker) Subscribe(pubkey string) (chan string, func()) {
	ch := make(chan string, 16)
	b.mu.Lock()
	if b.subs[pubkey] == nil {
		b.subs[pubkey] = make(map[chan string]struct{})
	}
	b.subs[pubkey][ch] = struct{}{}
	b.mu.Unlock()
	return ch, func() {
		b.mu.Lock()
		if set := b.subs[pubkey]; set != nil {
			delete(set, ch)
			if len(set) == 0 {
				delete(b.subs, pubkey)
			}
		}
		b.mu.Unlock()
		close(ch)
	}
}

func (b *Broker) Publish(pubkey, event string) {
	b.mu.RLock()
	set := b.subs[pubkey]
	for ch := range set {
		select {
		case ch <- event:
		default:
		}
	}
	b.mu.RUnlock()
}
