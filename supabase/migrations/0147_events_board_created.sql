-- 0147: account Home counts what happened on your recent boards since you
-- looked (#165), which reads events by board and time.
create index events_board_created_idx on public.events (board_id, created_at);
