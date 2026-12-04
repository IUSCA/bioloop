-- AlterTable
ALTER TABLE "workflow" ADD COLUMN     "revoked_by_id" INTEGER;

-- AddForeignKey
ALTER TABLE "workflow" ADD CONSTRAINT "workflow_revoked_by_id_fkey" FOREIGN KEY ("revoked_by_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
