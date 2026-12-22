-- members.group.update now also covers adding and removing a group's members.
-- Wording only: no role gains or loses a permission.
BEGIN;

UPDATE public.permissions
   SET description = 'Rename groups, and add or remove their members'
 WHERE module = 'members' AND action = 'group.update';

COMMIT;
