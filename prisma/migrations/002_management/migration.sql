ALTER TABLE "Entry"
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "recurrence" JSONB,
  ADD COLUMN "anchorDay" INTEGER,
  ADD COLUMN "scheduleKey" TEXT;
CREATE UNIQUE INDEX "Entry_scheduleKey_key" ON "Entry"("scheduleKey");
CREATE INDEX "Entry_kind_dueAt_idx" ON "Entry"("kind","dueAt");

CREATE TABLE "RecordAudit" (
  "id" SERIAL PRIMARY KEY,
  "entryId" UUID NOT NULL,
  "kind" "Kind" NOT NULL,
  "action" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "RecordAudit_entryId_at_idx" ON "RecordAudit"("entryId","at");

-- Version every change, including rapid updates within the same millisecond.
-- Keep history after deletion without copying note contents or amounts.
CREATE FUNCTION nexa_record_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE operation text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    INSERT INTO "RecordAudit" ("entryId",kind,action,version)
      VALUES (OLD.id, OLD.kind, CASE WHEN OLD.kind='reminders' THEN 'cancel' ELSE 'delete' END, OLD.version);
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    NEW.version := OLD.version + 1;
    operation := CASE
      WHEN NEW.kind='tasks' AND NEW.done IS DISTINCT FROM OLD.done THEN CASE WHEN NEW.done THEN 'complete' ELSE 'reopen' END
      WHEN NEW.kind='reminders' AND NEW."notifiedAt" IS NOT NULL AND NEW."notifiedAt" IS DISTINCT FROM OLD."notifiedAt" THEN 'deliver'
      WHEN NEW.kind='reminders' AND (NEW."dueAt" IS DISTINCT FROM OLD."dueAt" OR NEW.recurrence IS DISTINCT FROM OLD.recurrence) THEN 'reschedule'
      ELSE 'update' END;
  ELSE
    operation := 'create';
  END IF;
  INSERT INTO "RecordAudit" ("entryId",kind,action,version)
    VALUES (NEW.id,NEW.kind,operation,NEW.version);
  RETURN NEW;
END $$;
CREATE TRIGGER nexa_change BEFORE INSERT OR UPDATE OR DELETE ON "Entry"
  FOR EACH ROW EXECUTE FUNCTION nexa_record_change();
