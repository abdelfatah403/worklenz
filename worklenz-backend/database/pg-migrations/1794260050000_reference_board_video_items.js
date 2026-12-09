/**
 * Reference board: allow "video" items.
 *
 * The item type is guarded by a CHECK constraint, so it is replaced by one that
 * also accepts 'video'. Video files are stored in project_reference_images
 * (it already records mime type and size), so no new table is needed.
 * Safe to run more than once; no rows are changed or removed.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async (pgm) => {
  pgm.sql(`
    ALTER TABLE project_reference_items
      DROP CONSTRAINT IF EXISTS project_reference_items_type_check;

    ALTER TABLE project_reference_items
      ADD CONSTRAINT project_reference_items_type_check
      CHECK (type IN ('image', 'video', 'text', 'note', 'shape', 'frame', 'line', 'draw'));
  `);
};

/**
 * Restores the previous constraint without touching existing rows: it is added
 * NOT VALID, so video items already on a board are kept and only new ones are
 * refused.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.down = async (pgm) => {
  pgm.sql(`
    ALTER TABLE project_reference_items
      DROP CONSTRAINT IF EXISTS project_reference_items_type_check;

    ALTER TABLE project_reference_items
      ADD CONSTRAINT project_reference_items_type_check
      CHECK (type IN ('image', 'text', 'note', 'shape', 'frame', 'line', 'draw')) NOT VALID;
  `);
};
