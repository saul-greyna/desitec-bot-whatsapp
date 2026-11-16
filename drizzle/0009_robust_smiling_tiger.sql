ALTER TABLE "eventos_webhook" ADD COLUMN "intentos" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "eventos_webhook" ADD COLUMN "proximo_intento_en" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "eventos_webhook_reintentos_idx" ON "eventos_webhook" USING btree ("estado","proximo_intento_en");