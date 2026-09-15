package library

import (
	"crypto/rand"
	"encoding/hex"
)

// newID returns a random 128-bit ID as a 32-character hex string.
func newID() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic("crypto/rand unavailable: " + err.Error())
	}
	return hex.EncodeToString(b[:])
}
