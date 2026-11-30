-- A55-TR cache and daily usage. a55-translate.js also runs this
-- (create if not exists) on first use, so this file is only for running it
-- by hand before deploy. Rollback: drop table a55_note_translation, a55_translate_usage;
create table if not exists a55_note_translation (
	"noteId" varchar(32) not null references note(id) on delete cascade,
	"targetLang" varchar(8) not null,
	"srcHash" char(16) not null,
	"sourceLang" varchar(16),
	"skip" boolean not null default false,
	"cw" text,
	"text" text,
	"provider" varchar(96) not null,
	"createdAt" timestamptz not null default now(),
	primary key ("noteId", "targetLang"));
create index if not exists a55_nt_created on a55_note_translation ("createdAt");
create table if not exists a55_translate_usage (
	"day" date primary key,
	"reqs" integer not null default 0,
	"chars" integer not null default 0,
	"errors" integer not null default 0);
-- usage check: select * from a55_translate_usage order by day desc limit 7;
