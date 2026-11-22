package database

import (
	"database/sql"
	"path/filepath"
	"strings"
	"testing"
)

const oldArticlesSchema = `
CREATE TABLE publishers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL UNIQUE,
  homepage_url TEXT,
  favicon_url TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE articles (
  id TEXT PRIMARY KEY,
  url TEXT NOT NULL UNIQUE,
  canonical_url TEXT,
  title TEXT NOT NULL,
  description TEXT,
  publisher_id TEXT REFERENCES publishers (id) ON DELETE SET NULL,
  published_at TEXT,
  modified_at TEXT,
  content_html TEXT NOT NULL,
  content_text TEXT NOT NULL,
  word_count INTEGER NOT NULL DEFAULT 0,
  reading_time_seconds INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'unread' CHECK (status IN ('unread', 'reading', 'finished')),
  language TEXT,
  extraction_method TEXT,
  extraction_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);
`

func openTestDB(t *testing.T) *sql.DB {
	t.Helper()
	db, err := Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	t.Cleanup(func() { db.Close() })
	return db
}

func TestInitializeSchema_FreshDatabaseIsIdempotent(t *testing.T) {
	db := openTestDB(t)

	if err := InitializeSchema(db); err != nil {
		t.Fatalf("first initialize: %v", err)
	}
	assertColumn(t, db, "articles", "document_json")
	assertUserVersion(t, db, schemaVersion)

	if err := InitializeSchema(db); err != nil {
		t.Fatalf("second initialize: %v", err)
	}
	assertColumn(t, db, "articles", "document_json")
	assertUserVersion(t, db, schemaVersion)
}

func TestInitializeSchema_MigratesOldDatabaseAndPreservesRows(t *testing.T) {
	db := openTestDB(t)

	if _, err := db.Exec(oldArticlesSchema); err != nil {
		t.Fatalf("create old schema: %v", err)
	}
	_, err := db.Exec(`
		INSERT INTO articles (
			id, url, title, content_html, content_text,
			created_at, updated_at, fetched_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		"old-1", "https://example.com/old", "Old Article",
		"<p>Old HTML.</p>", "Old text.",
		"2026-01-02T03:04:05.000000Z", "2026-01-02T03:04:05.000000Z", "2026-01-02T03:04:05.000000Z")
	if err != nil {
		t.Fatalf("insert old row: %v", err)
	}
	assertUserVersion(t, db, 0)

	if err := InitializeSchema(db); err != nil {
		t.Fatalf("initialize over old schema: %v", err)
	}
	assertColumn(t, db, "articles", "document_json")
	assertUserVersion(t, db, schemaVersion)

	var title, contentHTML, contentText string
	var documentJSON sql.NullString
	err = db.QueryRow(`
		SELECT title, content_html, content_text, document_json
		FROM articles WHERE id = ?`, "old-1").
		Scan(&title, &contentHTML, &contentText, &documentJSON)
	if err != nil {
		t.Fatalf("read migrated row: %v", err)
	}
	if title != "Old Article" || contentHTML != "<p>Old HTML.</p>" || contentText != "Old text." {
		t.Errorf("row changed during migration: %q %q %q", title, contentHTML, contentText)
	}
	if documentJSON.Valid {
		t.Errorf("old row gained a document: %q", documentJSON.String)
	}
}

func TestInitializeSchema_HandlesColumnAddedBeforeVersionBump(t *testing.T) {
	db := openTestDB(t)

	if _, err := db.Exec(oldArticlesSchema); err != nil {
		t.Fatalf("create old schema: %v", err)
	}
	if _, err := db.Exec(`ALTER TABLE articles ADD COLUMN document_json TEXT`); err != nil {
		t.Fatalf("pre-add column: %v", err)
	}

	if err := InitializeSchema(db); err != nil {
		t.Fatalf("initialize partially migrated db: %v", err)
	}
	assertUserVersion(t, db, schemaVersion)
	assertColumn(t, db, "articles", "document_json")
}

func TestInitializeSchema_RejectsNewerSchemaVersion(t *testing.T) {
	db := openTestDB(t)
	if err := InitializeSchema(db); err != nil {
		t.Fatalf("initialize: %v", err)
	}
	if _, err := db.Exec(`PRAGMA user_version = 2`); err != nil {
		t.Fatalf("set user_version: %v", err)
	}

	err := InitializeSchema(db)
	if err == nil {
		t.Fatal("initializing a newer schema succeeded, want error")
	}
	if !strings.Contains(err.Error(), "newer") {
		t.Errorf("error = %v, want a newer-schema explanation", err)
	}
}

func assertColumn(t *testing.T, db *sql.DB, table, column string) {
	t.Helper()
	rows, err := db.Query(`PRAGMA table_info(` + table + `)`)
	if err != nil {
		t.Fatalf("table_info %s: %v", table, err)
	}
	defer rows.Close()

	for rows.Next() {
		var cid int
		var name, typ string
		var notNull, pk int
		var defaultValue sql.NullString
		if err := rows.Scan(&cid, &name, &typ, &notNull, &defaultValue, &pk); err != nil {
			t.Fatalf("scan table_info: %v", err)
		}
		if name == column {
			return
		}
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("table_info rows: %v", err)
	}
	t.Errorf("column %s.%s does not exist", table, column)
}

func assertUserVersion(t *testing.T, db *sql.DB, want int) {
	t.Helper()
	var got int
	if err := db.QueryRow(`PRAGMA user_version`).Scan(&got); err != nil {
		t.Fatalf("read user_version: %v", err)
	}
	if got != want {
		t.Errorf("user_version = %d, want %d", got, want)
	}
}
