CREATE FUNCTION protect_signed_rental_contract() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF EXISTS (SELECT 1 FROM "RentalApplication" WHERE "contractId" = OLD."id" AND "status" = 'SIGNED') AND (
            ROW(NEW."number", NEW."ownerId", NEW."propertyId", NEW."tenantId", NEW."startDate", NEW."endDate",
                NEW."rent", NEW."deposit", NEW."paymentDay") IS DISTINCT FROM
            ROW(OLD."number", OLD."ownerId", OLD."propertyId", OLD."tenantId", OLD."startDate", OLD."endDate",
                OLD."rent", OLD."deposit", OLD."paymentDay") OR
            (NEW."status" <> OLD."status" AND NOT (OLD."status" = 'ACTIVE' AND NEW."status" IN ('EXPIRED', 'TERMINATED')))
        ) THEN
            RAISE EXCEPTION 'signed rental contract is immutable' USING ERRCODE = '23514';
        END IF;
    END IF;

    IF NEW."status" = 'ACTIVE' THEN
        PERFORM "id" FROM "Property" WHERE "id" = NEW."propertyId" FOR UPDATE;
        IF EXISTS (
            SELECT 1 FROM "Contract" c JOIN "RentalApplication" a ON a."contractId" = c."id"
            WHERE c."propertyId" = NEW."propertyId" AND c."id" <> NEW."id" AND c."status" = 'ACTIVE' AND a."status" = 'SIGNED'
        ) THEN
            RAISE EXCEPTION 'property is occupied under a signed rental contract' USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER protect_signed_rental_contract
    BEFORE INSERT OR UPDATE ON "Contract" FOR EACH ROW EXECUTE FUNCTION protect_signed_rental_contract();

CREATE FUNCTION protect_signed_rental_property() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM "Contract" c JOIN "RentalApplication" a ON a."contractId" = c."id"
        WHERE c."propertyId" = NEW."id" AND c."status" = 'ACTIVE' AND a."status" = 'SIGNED'
            AND (NEW."status" = 'AVAILABLE' OR NEW."tenantId" IS DISTINCT FROM c."tenantId")
    ) THEN
        RAISE EXCEPTION 'property is occupied under a signed rental contract' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER protect_signed_rental_property
    BEFORE UPDATE OF "status", "tenantId" ON "Property" FOR EACH ROW EXECUTE FUNCTION protect_signed_rental_property();
