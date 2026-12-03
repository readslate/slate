CREATE TABLE IF NOT EXISTS articles (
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
  fetched_at TEXT NOT NULL,
  document_json TEXT,
  archived_at TEXT
);

CREATE TABLE IF NOT EXISTS authors (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS article_authors (
  article_id TEXT NOT NULL REFERENCES articles (id) ON DELETE CASCADE,
  author_id TEXT NOT NULL REFERENCES authors (id) ON DELETE CASCADE,
  author_order INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (article_id, author_id)
);

CREATE TABLE IF NOT EXISTS publishers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL UNIQUE,
  homepage_url TEXT,
  favicon_url TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tags (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS article_tags (
  article_id TEXT NOT NULL REFERENCES articles (id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
  PRIMARY KEY (article_id, tag_id)
);

CREATE TABLE IF NOT EXISTS article_highlights (
  id TEXT PRIMARY KEY NOT NULL,
  article_id TEXT NOT NULL REFERENCES articles (id) ON DELETE CASCADE,
  start_block_id TEXT NOT NULL,
  start_offset_utf16 INTEGER NOT NULL CHECK (start_offset_utf16 >= 0),
  end_block_id TEXT NOT NULL,
  end_offset_utf16 INTEGER NOT NULL CHECK (end_offset_utf16 >= 0),
  selected_text TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (article_id, start_block_id, start_offset_utf16, end_block_id, end_offset_utf16)
);

CREATE TABLE IF NOT EXISTS article_progress (
  article_id TEXT PRIMARY KEY NOT NULL REFERENCES articles (id) ON DELETE CASCADE,
  block_id TEXT,
  block_fraction REAL NOT NULL CHECK (block_fraction BETWEEN 0 AND 1),
  fraction REAL NOT NULL CHECK (fraction BETWEEN 0 AND 1)
);
