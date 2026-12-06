-- FitCheck D1 schema.
--   local:  npm run db:init:local
--   remote: npm run db:init

create table if not exists members (
  id         integer primary key autoincrement,
  name       text not null,
  token      text not null unique,
  created_at text not null default (datetime('now'))
);

create table if not exists daily_steps (
  member_id  integer not null references members(id) on delete cascade,
  day        text not null,                 -- 'YYYY-MM-DD', the phone's local day
  steps      integer not null check (steps >= 0),
  updated_at text not null,                 -- ISO timestamp
  primary key (member_id, day)
);

create index if not exists daily_steps_day on daily_steps (day);
create index if not exists daily_steps_updated on daily_steps (updated_at);
