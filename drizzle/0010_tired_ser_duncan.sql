CREATE TABLE "consumo_ia_diario" (
	"fecha" date PRIMARY KEY NOT NULL,
	"solicitudes" integer DEFAULT 0 NOT NULL,
	"tokens_entrada" bigint DEFAULT 0 NOT NULL,
	"tokens_salida" bigint DEFAULT 0 NOT NULL,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL
);
