-- Step 5: a plan can be waiting for payment. The Owner started it, and the
-- plan charge is issued but not paid yet. New opens still need 'active'.
-- In its own migration: a new enum value cannot be used in the transaction
-- that adds it.
alter type public.plan_status add value if not exists 'pending' before 'active';
