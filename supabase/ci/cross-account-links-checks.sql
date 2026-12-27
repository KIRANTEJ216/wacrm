BEGIN;

UPDATE public.signup_settings SET invite_only = FALSE;

INSERT INTO auth.users (id, email) VALUES
  ('a0000000-0000-4000-8000-000000000051', 'links-a@ci.test'),
  ('b0000000-0000-4000-8000-000000000052', 'links-b@ci.test');

SELECT set_config('ci.account_a', (SELECT account_id::TEXT FROM public.profiles WHERE user_id = 'a0000000-0000-4000-8000-000000000051'), true),
       set_config('ci.account_b', (SELECT account_id::TEXT FROM public.profiles WHERE user_id = 'b0000000-0000-4000-8000-000000000052'), true);

INSERT INTO public.contacts (id, user_id, account_id, phone) VALUES
  ('c1000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-000000000051', current_setting('ci.account_a')::UUID, '+100000000001'),
  ('c1000000-0000-4000-8000-0000000000b1', 'b0000000-0000-4000-8000-000000000052', current_setting('ci.account_b')::UUID, '+100000000002');

INSERT INTO public.tags (id, user_id, account_id, name) VALUES
  ('a2000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-000000000051', current_setting('ci.account_a')::UUID, 'TagA'),
  ('a2000000-0000-4000-8000-0000000000b1', 'b0000000-0000-4000-8000-000000000052', current_setting('ci.account_b')::UUID, 'TagB');

INSERT INTO public.custom_fields (id, user_id, account_id, field_name) VALUES
  ('f1000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-000000000051', current_setting('ci.account_a')::UUID, 'FieldA'),
  ('f1000000-0000-4000-8000-0000000000b1', 'b0000000-0000-4000-8000-000000000052', current_setting('ci.account_b')::UUID, 'FieldB');

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE contype = 'f'
      AND confrelid = 'public.contacts'::regclass
    GROUP BY conrelid
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'two links from one table to contacts make every API request that joins them fail';
  END IF;
END
$$;

INSERT INTO public.conversations (id, user_id, account_id, contact_id) VALUES
  ('c0000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-000000000051', current_setting('ci.account_a')::UUID, 'c1000000-0000-4000-8000-0000000000a1'),
  ('c0000000-0000-4000-8000-0000000000b1', 'b0000000-0000-4000-8000-000000000052', current_setting('ci.account_b')::UUID, 'c1000000-0000-4000-8000-0000000000b1');

INSERT INTO public.messages (id, conversation_id, sender_type) VALUES
  ('a3000000-0000-4000-8000-0000000000a1', 'c0000000-0000-4000-8000-0000000000a1', 'agent'),
  ('a3000000-0000-4000-8000-0000000000b1', 'c0000000-0000-4000-8000-0000000000b1', 'agent');

INSERT INTO public.pipelines (id, user_id, account_id, name) VALUES
  ('d1000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-000000000051', current_setting('ci.account_a')::UUID, 'Sales');
INSERT INTO public.pipeline_stages (id, pipeline_id, name, position) VALUES
  ('e1000000-0000-4000-8000-0000000000a1', 'd1000000-0000-4000-8000-0000000000a1', 'New', 0);

DO $$
BEGIN
  BEGIN
    INSERT INTO public.conversations (user_id, account_id, contact_id)
    VALUES ('a0000000-0000-4000-8000-000000000051', current_setting('ci.account_a')::UUID, 'c1000000-0000-4000-8000-0000000000b1');
    RAISE EXCEPTION 'a conversation was allowed to reference another account''s contact';
  EXCEPTION WHEN foreign_key_violation OR check_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO public.deals (user_id, account_id, pipeline_id, stage_id, title, value, contact_id)
    VALUES ('a0000000-0000-4000-8000-000000000051', current_setting('ci.account_a')::UUID,
            'd1000000-0000-4000-8000-0000000000a1', 'e1000000-0000-4000-8000-0000000000a1', 'Deal', 1,
            'c1000000-0000-4000-8000-0000000000b1');
    RAISE EXCEPTION 'a deal was allowed to reference another account''s contact';
  EXCEPTION WHEN foreign_key_violation OR check_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO public.contact_tags (contact_id, tag_id)
    VALUES ('c1000000-0000-4000-8000-0000000000a1', 'a2000000-0000-4000-8000-0000000000b1');
    RAISE EXCEPTION 'a contact was allowed a tag from another account';
  EXCEPTION WHEN foreign_key_violation OR check_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO public.contact_custom_values (contact_id, custom_field_id, value)
    VALUES ('c1000000-0000-4000-8000-0000000000a1', 'f1000000-0000-4000-8000-0000000000b1', 'x');
    RAISE EXCEPTION 'a contact was allowed a custom field from another account';
  EXCEPTION WHEN foreign_key_violation OR check_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO public.messages (conversation_id, sender_type, reply_to_message_id)
    VALUES ('c0000000-0000-4000-8000-0000000000a1', 'agent', 'a3000000-0000-4000-8000-0000000000b1');
    RAISE EXCEPTION 'a message was allowed to reply to another conversation''s message';
  EXCEPTION WHEN foreign_key_violation OR check_violation THEN NULL;
  END;
END
$$;

INSERT INTO public.contact_tags (contact_id, tag_id)
VALUES ('c1000000-0000-4000-8000-0000000000a1', 'a2000000-0000-4000-8000-0000000000a1');

INSERT INTO public.contact_custom_values (contact_id, custom_field_id, value)
VALUES ('c1000000-0000-4000-8000-0000000000a1', 'f1000000-0000-4000-8000-0000000000a1', 'ok');

INSERT INTO public.messages (conversation_id, sender_type, reply_to_message_id)
VALUES ('c0000000-0000-4000-8000-0000000000a1', 'agent', 'a3000000-0000-4000-8000-0000000000a1');

INSERT INTO public.deals (id, user_id, account_id, pipeline_id, stage_id, title, value, contact_id)
VALUES ('aa000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-000000000051',
        current_setting('ci.account_a')::UUID, 'd1000000-0000-4000-8000-0000000000a1',
        'e1000000-0000-4000-8000-0000000000a1', 'Deal', 1, 'c1000000-0000-4000-8000-0000000000a1');

DELETE FROM public.contacts WHERE id = 'c1000000-0000-4000-8000-0000000000a1';

DO $$
DECLARE
  v_contact UUID;
BEGIN
  SELECT contact_id INTO v_contact FROM public.deals WHERE id = 'aa000000-0000-4000-8000-0000000000a1';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'deleting a contact also deleted its deal instead of clearing the link';
  END IF;
  IF v_contact IS NOT NULL THEN
    RAISE EXCEPTION 'deleting a contact left the deal pointing at it (contact_id=%)', v_contact;
  END IF;
END
$$;

INSERT INTO public.catalog_categories (id, account_id, kind, name) VALUES
  ('ca000000-0000-4000-8000-0000000000a1', current_setting('ci.account_a')::UUID, 'service', 'Hair'),
  ('ca000000-0000-4000-8000-0000000000b1', current_setting('ci.account_b')::UUID, 'service', 'Skin');
INSERT INTO public.catalog_items (account_id, category_id, name) VALUES
  (current_setting('ci.account_a')::UUID, 'ca000000-0000-4000-8000-0000000000a1', 'Haircut'),
  (current_setting('ci.account_b')::UUID, 'ca000000-0000-4000-8000-0000000000b1', 'Facial');

DO $$
BEGIN
  INSERT INTO public.catalog_items (account_id, category_id, name)
  VALUES (current_setting('ci.account_a')::UUID, 'ca000000-0000-4000-8000-0000000000b1', 'Stray');
  RAISE EXCEPTION 'a catalog item was allowed in another account''s category';
EXCEPTION WHEN foreign_key_violation THEN NULL;
END
$$;

SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000051","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  IF (SELECT array_agg(name) FROM public.catalog_items) IS DISTINCT FROM ARRAY['Haircut'] THEN
    RAISE EXCEPTION 'a member does not see exactly their own account''s catalog';
  END IF;
  BEGIN
    INSERT INTO public.catalog_categories (account_id, kind, name)
    VALUES (current_setting('ci.account_a')::UUID, 'service', 'Direct');
    RAISE EXCEPTION 'the catalog can be written without going through the API';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END
$$;
RESET ROLE;

ROLLBACK;
