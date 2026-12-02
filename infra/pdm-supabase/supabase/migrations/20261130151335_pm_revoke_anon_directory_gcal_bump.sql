-- pm.list_directory: signed-in users only (every client call is authenticated)
grant execute on function pm.list_directory() to authenticated, service_role;
revoke execute on function pm.list_directory() from public, anon;

-- internal only: no client calls these; cron runs sync_gcal as postgres (owner)
grant execute on function pm.on_vault_revision_bump(uuid, text, uuid) to service_role;
revoke execute on function pm.on_vault_revision_bump(uuid, text, uuid) from public, anon, authenticated;
grant execute on function pm.sync_gcal() to service_role;
revoke execute on function pm.sync_gcal() from public, anon, authenticated;
