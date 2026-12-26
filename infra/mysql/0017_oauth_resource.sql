-- NULL is reserved for existing Open API grants issued before resource binding.
SET @ddl = IF(EXISTS (
  SELECT 1 FROM information_schema.columns
  WHERE table_schema=DATABASE() AND table_name='oauth_grants' AND column_name='resource'
), 'SELECT 1', 'ALTER TABLE oauth_grants ADD COLUMN resource VARCHAR(512) NULL');
PREPARE add_resource FROM @ddl;
EXECUTE add_resource;
DEALLOCATE PREPARE add_resource;
