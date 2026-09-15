package database

import (
	"database/sql"
	_ "embed"

	_ "modernc.org/sqlite"
)

//go:embed schema.sql
var schema string

func Open(path string) (*sql.DB, error) {
	db, err := sql.Open("sqlite", path)
	if err != nil {
		return nil, err
	}

	if _, err := db.Exec(`
        PRAGMA foreign_keys = ON;
        PRAGMA journal_mode = WAL;
        PRAGMA busy_timeout = 5000;
    `); err != nil {
		db.Close()
		return nil, err
	}

	return db, nil
}

// InitializeSchema applies the initial schema. The schema is embedded at
// build time so this works no matter what the process working directory is.
func InitializeSchema(db *sql.DB) error {
	_, err := db.Exec(schema)
	return err
}
