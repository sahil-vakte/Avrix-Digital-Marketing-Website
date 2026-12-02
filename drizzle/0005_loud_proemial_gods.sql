ALTER TABLE "applications" ADD COLUMN "campaign_sender_user_id" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "smtp_host" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "smtp_port" integer;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "smtp_user" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "smtp_pass_enc" text;--> statement-breakpoint
ALTER TABLE "applications" ADD CONSTRAINT "applications_campaign_sender_user_id_users_id_fk" FOREIGN KEY ("campaign_sender_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;