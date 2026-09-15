package article

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func serve(t *testing.T, handler http.HandlerFunc) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)
	return srv
}

func TestFetch_SuccessAndFinalURL(t *testing.T) {
	srv := serve(t, func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("<html><body>hi</body></html>"))
	})
	f := NewFetcher()
	body, finalURL, err := f.Fetch(context.Background(), srv.URL+"/page")
	if err != nil {
		t.Fatalf("Fetch: %v", err)
	}
	if !strings.Contains(string(body), "hi") {
		t.Errorf("body = %q", body)
	}
	if finalURL != srv.URL+"/page" {
		t.Errorf("finalURL = %q", finalURL)
	}
}

func TestFetch_FollowsRedirects(t *testing.T) {
	srv := serve(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/final" {
			w.Write([]byte("<html><body>final page</body></html>"))
			return
		}
		http.Redirect(w, r, "/final", http.StatusFound)
	})
	_, finalURL, err := NewFetcher().Fetch(context.Background(), srv.URL+"/start")
	if err != nil {
		t.Fatalf("Fetch: %v", err)
	}
	if finalURL != srv.URL+"/final" {
		t.Errorf("finalURL = %q, want redirect target", finalURL)
	}
}

func TestFetch_HTTPError(t *testing.T) {
	srv := serve(t, func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "nope", http.StatusNotFound)
	})
	if _, _, err := NewFetcher().Fetch(context.Background(), srv.URL); err == nil {
		t.Fatal("expected error for 404")
	}
}

func TestValidateURL(t *testing.T) {
	cases := map[string]bool{
		"https://example.com/a":  true,
		"http://example.com":     true,
		"ftp://example.com/x":    false,
		"javascript:alert(1)":    false,
		"file:///etc/passwd":     false,
		"example.com/no-scheme":  false,
		"":                       false,
		"https://[not-a-host]/x": false,
	}
	for in, wantOK := range cases {
		err := ValidateURL(in)
		if (err == nil) != wantOK {
			t.Errorf("ValidateURL(%q) = %v, wantOK = %v", in, err, wantOK)
		}
	}
}
