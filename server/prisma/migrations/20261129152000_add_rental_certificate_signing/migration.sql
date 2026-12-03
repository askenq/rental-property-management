ALTER TABLE "User" ADD COLUMN "rentalSigningFingerprint" TEXT;
CREATE UNIQUE INDEX "User_rentalSigningFingerprint_key" ON "User"("rentalSigningFingerprint");

ALTER TABLE "RentalListing" ADD COLUMN "area" DOUBLE PRECISION, ADD COLUMN "rooms" INTEGER;
UPDATE "RentalListing" AS listing SET "area" = property."area", "rooms" = property."rooms"
FROM "Property" AS property WHERE property."id" = listing."propertyId";
ALTER TABLE "RentalListing" ALTER COLUMN "area" SET NOT NULL, ALTER COLUMN "rooms" SET NOT NULL;
