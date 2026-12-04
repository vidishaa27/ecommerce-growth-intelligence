-- AlterTable
ALTER TABLE "customers" ALTER COLUMN "city" DROP NOT NULL;
ALTER TABLE "customers" ALTER COLUMN "state" DROP NOT NULL;

-- CreateSequence
CREATE SEQUENCE IF NOT EXISTS "customer_code_seq" START WITH 1 INCREMENT BY 1;
