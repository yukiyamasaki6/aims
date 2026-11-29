begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

UPDATE "auth"."users"
SET "banned_until" = '9999-01-01 00:00:00+00',
    "confirmation_token" = '',
    "recovery_token" = '',
    "email_change_token_new" = '',
    "email_change" = ''
WHERE "id" = '00000000-0000-4000-8000-000000000001';

commit;
