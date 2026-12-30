const knex = require('knex');

const isProduction = process.env.NODE_ENV === 'production';

// Strict validation in production mode
if (isProduction) {
  if (!process.env.DB_PASSWORD) {
    throw new Error("Fatal Database Configuration Error: DB_PASSWORD must be configured in production environment.");
  }
  if (!process.env.DB_HOST || process.env.DB_HOST === '127.0.0.1' || process.env.DB_HOST === 'localhost') {
    console.warn("⚠️ [SECURITY WARNING] Production database host is configured as localhost/127.0.0.1. Ensure this is intentional.");
  }
}

const dbOptions = {
  client: 'mysql2',
  connection: {
    host: process.env.DB_HOST || "127.0.0.1",
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "",
    database: process.env.DB_NAME || "college_feedback_system",
    port: Number(process.env.DB_PORT) || 3306,
    ssl: process.env.DB_SSL === 'true' ? {
      rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false',
      ca: process.env.DB_CA_CERT || undefined
    } : false,
    enableKeepAlive: true,
    keepAliveInitialDelay: 10000,
    connectTimeout: 30000,
  },
  pool: { 
    min: 0, 
    max: 12,
    acquireTimeoutMillis: 45000,
    idleTimeoutMillis: 15000,
    reapIntervalMillis: 1000,
    createRetryIntervalMillis: 200,
    afterCreate: (conn, done) => {
      conn.query('SET NAMES utf8mb4;', (err) => {
        done(err, conn);
      });
    }
  }
};

const db = knex(dbOptions);

// Self-healing: Sequentially ensure required core tables exist on boot (prevents startup pool saturation)
async function ensureCoreTables() {
  const runTableCheck = async (label, fn) => {
    try {
      await fn();
    } catch (e) {
      console.error(`Auto-migration warning (${label}):`, e.message);
    }
  };

  await runTableCheck('express_sessions', async () => {
    if (!(await db.schema.hasTable('express_sessions'))) {
      await db.schema.createTable('express_sessions', table => {
        table.string('session_id', 128).primary();
        table.integer('expires', 11).unsigned().notNullable();
        table.text('data', 'mediumtext').nullable();
        table.index(['expires'], 'idx_express_sessions_expires');
      });
      console.log('✅ Created missing express_sessions table in database');
    }
  });

  await runTableCheck('global_used_tokens', async () => {
    if (!(await db.schema.hasTable('global_used_tokens'))) {
      await db.schema.createTable('global_used_tokens', table => {
        table.string('token', 100).primary();
        table.timestamp('created_at').defaultTo(db.fn.now());
      });
      console.log('✅ Created missing global_used_tokens table in database');
    }
  });

  await runTableCheck('global_submission_deadletter', async () => {
    if (!(await db.schema.hasTable('global_submission_deadletter'))) {
      await db.schema.createTable('global_submission_deadletter', table => {
        table.increments('id').primary();
        table.string('dept_id', 50).notNullable();
        table.string('session_id', 50).notNullable();
        table.text('payload', 'longtext').notNullable();
        table.text('error_message').nullable();
        table.integer('retry_count').defaultTo(0);
        table.string('status', 20).defaultTo('pending');
        table.timestamp('created_at').defaultTo(db.fn.now());
        table.timestamp('updated_at').defaultTo(db.fn.now());
        table.index(['status', 'created_at'], 'idx_deadletter_status');
        table.index(['session_id', 'dept_id'], 'idx_deadletter_session');
      });
      console.log('✅ Created missing global_submission_deadletter table in database');
    }
  });

  await runTableCheck('global_faculty_remarks', async () => {
    if (!(await db.schema.hasTable('global_faculty_remarks'))) {
      await db.schema.createTable('global_faculty_remarks', table => {
        table.increments('id').primary();
        table.string('session_id', 50).notNullable();
        table.string('dept_id', 50).notNullable();
        table.string('faculty_id', 50).notNullable();
        table.string('course_id', 50).notNullable();
        table.text('remark_text').notNullable();
        table.decimal('sentiment_score', 5, 2).nullable();
        table.timestamp('created_at').defaultTo(db.fn.now());
        table.index(['session_id', 'dept_id'], 'idx_fac_remarks_session');
        table.index(['faculty_id', 'course_id'], 'idx_fac_remarks_faculty');
      });
      console.log('✅ Created missing global_faculty_remarks table in database');
    }
  });

  await runTableCheck('global_section_remarks', async () => {
    if (!(await db.schema.hasTable('global_section_remarks'))) {
      await db.schema.createTable('global_section_remarks', table => {
        table.increments('id').primary();
        table.string('session_id', 50).notNullable();
        table.string('dept_id', 50).notNullable();
        table.string('faculty_id', 50).notNullable();
        table.string('course_id', 50).notNullable();
        table.string('section_heading', 255).notNullable();
        table.text('remark_text').notNullable();
        table.timestamp('created_at').defaultTo(db.fn.now());
        table.index(['faculty_id', 'course_id', 'section_heading'], 'idx_section_remarks_lookup');
        table.index(['session_id', 'dept_id'], 'idx_section_remarks_session');
      });
      console.log('✅ Created missing global_section_remarks table in database');
    }
  });

  await runTableCheck('global_department_activity_logs', async () => {
    if (!(await db.schema.hasTable('global_department_activity_logs'))) {
      await db.schema.createTable('global_department_activity_logs', table => {
        table.increments('log_id').primary();
        table.string('dept_id', 50).notNullable();
        table.string('action_type', 50).notNullable();
        table.string('entity', 50).notNullable().defaultTo('SYSTEM');
        table.text('description').notNullable();
        table.string('ip_address', 100).nullable();
        table.string('device_info', 255).nullable();
        table.string('status', 20).defaultTo('SUCCESS');
        table.timestamp('created_at').defaultTo(db.fn.now());
        table.index(['dept_id', 'created_at'], 'idx_activity_dept_created');
        table.index(['action_type'], 'idx_activity_action');
      });
      console.log('✅ Created missing global_department_activity_logs table in database');
    }
  });

  await runTableCheck('global_faculty_scorecards', async () => {
    if (!(await db.schema.hasTable('global_faculty_scorecards'))) {
      await db.schema.createTable('global_faculty_scorecards', table => {
        table.string('dept_id', 50).notNullable();
        table.string('faculty_id', 50).notNullable();
        table.string('course_id', 50).notNullable();
        table.string('session_id', 50).notNullable();
        
        table.integer('total_score_sum').notNullable().defaultTo(0);
        table.integer('ratings_count').notNullable().defaultTo(0);
        table.integer('genuine_count').notNullable().defaultTo(0);
        
        table.integer('excellent_count').notNullable().defaultTo(0);
        table.integer('good_count').notNullable().defaultTo(0);
        table.integer('average_count').notNullable().defaultTo(0);
        table.integer('poor_count').notNullable().defaultTo(0);
        
        table.primary(['dept_id', 'faculty_id', 'course_id', 'session_id']);
        table.index(['session_id', 'dept_id'], 'idx_scorecards_session_dept');
        table.index(['faculty_id'], 'idx_scorecards_faculty');
      });
      console.log('✅ Created missing global_faculty_scorecards table in database');

      try {
        const feedbackExists = await db.schema.hasTable('global_student_feedback');
        if (feedbackExists) {
          await db.raw(`
            INSERT IGNORE INTO global_faculty_scorecards (
              dept_id, faculty_id, course_id, session_id, 
              total_score_sum, ratings_count, genuine_count, 
              excellent_count, good_count, average_count, poor_count
            )
            SELECT 
              dept_id, 
              faculty_id, 
              course_id, 
              session_id, 
              SUM(CASE WHEN is_genuine = 1 THEN rating ELSE 0 END) as total_score_sum, 
              COUNT(rating) as ratings_count, 
              SUM(CASE WHEN is_genuine = 1 THEN 1 ELSE 0 END) as genuine_count, 
              SUM(CASE WHEN is_genuine = 1 AND rating >= 4.5 THEN 1 ELSE 0 END) as excellent_count, 
              SUM(CASE WHEN is_genuine = 1 AND rating >= 3.5 AND rating < 4.5 THEN 1 ELSE 0 END) as good_count, 
              SUM(CASE WHEN is_genuine = 1 AND rating >= 2.5 AND rating < 3.5 THEN 1 ELSE 0 END) as average_count, 
              SUM(CASE WHEN is_genuine = 1 AND rating < 2.5 THEN 1 ELSE 0 END) as poor_count
            FROM global_student_feedback
            GROUP BY dept_id, faculty_id, course_id, session_id
          `);
        }
      } catch (backfillErr) {
        console.warn('Scorecard backfill warning:', backfillErr.message);
      }
    }
  });
}

const safeAddIndex = async (tableName, indexName, columnsSql) => {
  try {
    await db.raw(`ALTER TABLE ${tableName} ADD INDEX ${indexName} (${columnsSql})`);
    console.log(`✅ [Database Index] Added index ${indexName} on ${tableName}(${columnsSql})`);
  } catch (err) {
    if (!err.message?.includes('Duplicate key name') && err.code !== 'ER_DUP_KEYNAME') {
      console.warn(`[Database Index] Notice on ${indexName}:`, err.message);
    }
  }
};

const safeAddUniqueIndex = async (tableName, indexName, columnsSql) => {
  try {
    await db.raw(`ALTER TABLE ${tableName} ADD UNIQUE INDEX ${indexName} (${columnsSql})`);
    console.log(`✅ [Database Index] Added unique index ${indexName} on ${tableName}(${columnsSql})`);
  } catch (err) {
    if (!err.message?.includes('Duplicate key name') && err.code !== 'ER_DUP_KEYNAME') {
      console.warn(`[Database Index] Notice on unique ${indexName}:`, err.message);
    }
  }
};

async function ensurePerformanceIndexes() {
  try {
    await db.raw('SELECT 1');
    await ensureCoreTables();
    const feedbackExists = await db.schema.hasTable('global_student_feedback');
    if (feedbackExists) {
      await db.schema.hasColumn('global_student_feedback', 'is_genuine').then(async exists => {
        if (!exists) {
          await db.schema.table('global_student_feedback', t => t.boolean('is_genuine').defaultTo(true));
          console.log('✅ Added missing is_genuine column for variance shadowbanning');
        }
      });

      const hasIntegrity = await db.schema.hasColumn('global_student_feedback', 'integrity_status');
      if (!hasIntegrity) {
        await db.schema.table('global_student_feedback', t => {
          t.string('integrity_status', 30).defaultTo('verified');
          t.integer('submission_attempt').defaultTo(1);
          t.text('justification_remark').nullable();
        });
        console.log('✅ Added integrity_status, submission_attempt, and justification_remark to global_student_feedback');
      }

      const hasSubmissionId = await db.schema.hasColumn('global_student_feedback', 'submission_id');
      if (!hasSubmissionId) {
        await db.schema.table('global_student_feedback', t => {
          t.string('submission_id', 64).nullable();
        });
        console.log('✅ Added submission_id column to global_student_feedback');
      }

      // Composite covering indexes for session reports, averages, and trend analytics
      await safeAddIndex('global_student_feedback', 'idx_feedback_submission_id', 'submission_id');
      await safeAddIndex('global_student_feedback', 'idx_feedback_session_dept', 'session_id, dept_id');
      await safeAddIndex('global_student_feedback', 'idx_feedback_faculty_course', 'faculty_id, course_id, dept_id');
      await safeAddIndex('global_student_feedback', 'idx_feedback_session_fac_genuine', 'session_id, faculty_id, is_genuine, rating');
      await safeAddIndex('global_student_feedback', 'idx_feedback_dept_genuine_rating', 'dept_id, is_genuine, rating');
      await safeAddIndex('global_student_feedback', 'idx_feedback_session_question', 'session_id, is_genuine, question_id, rating');
      await safeAddIndex('global_student_feedback', 'idx_feedback_dept_created', 'dept_id, is_genuine, created_at');
      await safeAddIndex('global_student_feedback', 'idx_feedback_session_integrity', 'session_id, integrity_status');

      // 4-Cycle Student Feedback Isolation
      const hasCycleFeedback = await db.schema.hasColumn('global_student_feedback', 'cycle_number');
      if (!hasCycleFeedback) {
        await db.schema.table('global_student_feedback', t => {
          t.integer('cycle_number').notNullable().defaultTo(1);
        });
        console.log('✅ Added cycle_number column to global_student_feedback');
      }
      await safeAddIndex('global_student_feedback', 'idx_feedback_cycle', 'session_id, cycle_number, faculty_id');
    }

    const studentsExists = await db.schema.hasTable('global_students');
    if (studentsExists) {
      const hasEnrollmentStatus = await db.schema.hasColumn('global_students', 'enrollment_status');
      if (!hasEnrollmentStatus) {
        await db.schema.table('global_students', t => {
          t.string('enrollment_status', 20).notNullable().defaultTo('active');
          t.datetime('graduated_at').nullable();
        });
        console.log('✅ Added enrollment_status and graduated_at columns to global_students');
      }

      // Rapid turnout, attendance, and section filtering indexes
      await safeAddIndex('global_students', 'idx_students_dept_sem_sec', 'dept_id, sem, section');
      await safeAddIndex('global_students', 'idx_students_session_feedback', 'session_id, feedback_given');
      await safeAddIndex('global_students', 'idx_students_dept_feedback', 'dept_id, feedback_given');
      await safeAddIndex('global_students', 'idx_students_dept_status_sem', 'dept_id, enrollment_status, sem');
    }

    const promotionsExists = await db.schema.hasTable('global_student_promotions');
    if (!promotionsExists) {
      await db.schema.createTable('global_student_promotions', table => {
        table.increments('promotion_id').primary();
        table.string('dept_id', 50).notNullable();
        table.string('mode', 30).notNullable();
        table.string('summary_label', 255).notNullable();
        table.integer('student_count').notNullable().defaultTo(0);
        table.string('promoted_by', 100).nullable();
        table.text('snapshot_payload', 'longtext').notNullable();
        table.datetime('reverted_at').nullable();
        table.timestamp('created_at').defaultTo(db.fn.now());
        table.index(['dept_id', 'created_at'], 'idx_promotions_dept_created');
      });
      console.log('✅ Created missing global_student_promotions table in database');
    }

    const sessionsExists = await db.schema.hasTable('global_sessions');
    if (sessionsExists) {
      const hasIsArchived = await db.schema.hasColumn('global_sessions', 'is_archived');
      if (!hasIsArchived) {
        await db.schema.table('global_sessions', t => {
          t.boolean('is_archived').notNullable().defaultTo(false);
          t.datetime('archived_at').nullable();
        });
        console.log('✅ Added is_archived and archived_at columns to global_sessions');
      }

      // 4-Cycle Session State Machine
      const hasCurrentCycle = await db.schema.hasColumn('global_sessions', 'current_cycle');
      if (!hasCurrentCycle) {
        await db.schema.table('global_sessions', t => {
          t.integer('current_cycle').notNullable().defaultTo(1);
          t.integer('total_cycles').notNullable().defaultTo(4);
          t.datetime('cycle_1_ended_at').nullable();
          t.datetime('cycle_2_ended_at').nullable();
          t.datetime('cycle_3_ended_at').nullable();
          t.datetime('cycle_4_ended_at').nullable();
        });
        console.log('✅ Added current_cycle, total_cycles, and cycle_X_ended_at columns to global_sessions');
      }

      // Ensure status ENUM supports active, inactive, archived, and ended (upgrades legacy production schemas)
      try {
        const [colRows] = await db.raw(
          `SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'global_sessions' AND COLUMN_NAME = 'status'`
        );
        const colType = String(colRows?.[0]?.COLUMN_TYPE || '').toLowerCase();
        if (colType && (!colType.includes("'inactive'") || !colType.includes("'archived'"))) {
          await db.raw(
            `ALTER TABLE global_sessions MODIFY COLUMN status ENUM('active','inactive','archived','ended') NOT NULL DEFAULT 'active'`
          );
          console.log('✅ Upgraded global_sessions.status ENUM to support active, inactive, archived, ended');
        }
      } catch (enumErr) {
        console.warn('[Sessions ENUM Upgrade] Notice:', enumErr.message);
      }

      // Instant coordinator sorting, active session guards, and archive filtering
      await safeAddIndex('global_sessions', 'idx_sessions_dept_status_created', 'dept_id, status, created_at');
      await safeAddIndex('global_sessions', 'idx_sessions_active_lookup', 'dept_id, sem, section, status');
      await safeAddIndex('global_sessions', 'idx_sessions_dept_archived', 'dept_id, is_archived, status');
      await safeAddIndex('global_sessions', 'idx_sessions_cycle', 'session_id, current_cycle');
    }

    const scorecardsExists = await db.schema.hasTable('global_faculty_scorecards');
    if (scorecardsExists) {
      const hasRawScores = await db.schema.hasColumn('global_faculty_scorecards', 'raw_score_sum');
      if (!hasRawScores) {
        await db.schema.table('global_faculty_scorecards', t => {
          t.integer('raw_score_sum').notNullable().defaultTo(0);
          t.integer('raw_ratings_count').notNullable().defaultTo(0);
        });
        console.log('✅ Added raw_score_sum and raw_ratings_count to global_faculty_scorecards');
      }

      // 4-Cycle Scorecard Isolation
      const hasCycleScorecards = await db.schema.hasColumn('global_faculty_scorecards', 'cycle_number');
      if (!hasCycleScorecards) {
        await db.schema.table('global_faculty_scorecards', t => {
          t.integer('cycle_number').notNullable().defaultTo(1);
        });
        console.log('✅ Added cycle_number column to global_faculty_scorecards');
      }

      // Verify Primary Key includes cycle_number (with TiDB clustered-index shadow-table fallback)
      try {
        const [pkRows] = await db.raw(
          `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'global_faculty_scorecards' AND CONSTRAINT_NAME = 'PRIMARY'`
        );
        const pkCols = (pkRows || []).map(r => String(r.COLUMN_NAME || '').toLowerCase());
        if (pkCols.length > 0 && !pkCols.includes('cycle_number')) {
          try {
            await db.raw('ALTER TABLE global_faculty_scorecards DROP PRIMARY KEY, ADD PRIMARY KEY (dept_id, faculty_id, course_id, session_id, cycle_number)');
            console.log('✅ Updated global_faculty_scorecards PRIMARY KEY to include cycle_number');
          } catch (altErr) {
            console.warn('Direct PK alter unsupported (initiating lossless shadow-table swap):', altErr.message);
            await db.raw('DROP TABLE IF EXISTS global_faculty_scorecards_v2');
            await db.schema.createTable('global_faculty_scorecards_v2', table => {
              table.string('dept_id', 50).notNullable();
              table.string('faculty_id', 50).notNullable();
              table.string('course_id', 50).notNullable();
              table.string('session_id', 50).notNullable();
              table.integer('cycle_number').notNullable().defaultTo(1);
              table.integer('total_score_sum').notNullable().defaultTo(0);
              table.integer('ratings_count').notNullable().defaultTo(0);
              table.integer('genuine_count').notNullable().defaultTo(0);
              table.integer('excellent_count').notNullable().defaultTo(0);
              table.integer('good_count').notNullable().defaultTo(0);
              table.integer('average_count').notNullable().defaultTo(0);
              table.integer('poor_count').notNullable().defaultTo(0);
              table.integer('raw_score_sum').notNullable().defaultTo(0);
              table.integer('raw_ratings_count').notNullable().defaultTo(0);
              table.primary(['dept_id', 'faculty_id', 'course_id', 'session_id', 'cycle_number']);
              table.index(['dept_id', 'session_id'], 'idx_scorecards_dept_session');
              table.index(['session_id', 'cycle_number'], 'idx_scorecards_cycle');
            });

            const [srcCountRow] = await db.raw('SELECT COUNT(*) as cnt FROM global_faculty_scorecards');
            const srcCount = Number(srcCountRow?.[0]?.cnt || 0);
            if (srcCount > 0) {
              await db.raw(`
                INSERT INTO global_faculty_scorecards_v2 (
                  dept_id, faculty_id, course_id, session_id, cycle_number,
                  total_score_sum, ratings_count, genuine_count,
                  excellent_count, good_count, average_count, poor_count,
                  raw_score_sum, raw_ratings_count
                )
                SELECT
                  dept_id, faculty_id, course_id, session_id, COALESCE(cycle_number, 1),
                  total_score_sum, ratings_count, genuine_count,
                  excellent_count, good_count, average_count, poor_count,
                  COALESCE(raw_score_sum, 0), COALESCE(raw_ratings_count, 0)
                FROM global_faculty_scorecards
              `);
            }
            const [dstCountRow] = await db.raw('SELECT COUNT(*) as cnt FROM global_faculty_scorecards_v2');
            const dstCount = Number(dstCountRow?.[0]?.cnt || 0);
            if (dstCount === srcCount) {
              await db.raw('DROP TABLE IF EXISTS global_faculty_scorecards_legacy_bak');
              await db.raw('RENAME TABLE global_faculty_scorecards TO global_faculty_scorecards_legacy_bak, global_faculty_scorecards_v2 TO global_faculty_scorecards');
              console.log(`✅ Migrated ${dstCount} scorecard rows via shadow-table swap to 5-column PK`);
            } else {
              await db.raw('DROP TABLE IF EXISTS global_faculty_scorecards_v2');
              console.error(`❌ Shadow-table count mismatch (${dstCount} vs ${srcCount}). Aborted swap to preserve data.`);
            }
          }
        }
      } catch (pkErr) {
        console.warn('PK update notice on global_faculty_scorecards:', pkErr.message);
      }

      // Fast department scorecard summaries
      await safeAddIndex('global_faculty_scorecards', 'idx_scorecards_dept_session', 'dept_id, session_id');
      await safeAddIndex('global_faculty_scorecards', 'idx_scorecards_cycle', 'session_id, cycle_number');
    }

    // 4-Cycle Remarks Isolation
    const remarksTables = ['global_faculty_remarks', 'global_section_remarks', 'global_session_remarks'];
    for (const rTable of remarksTables) {
      const tblExists = await db.schema.hasTable(rTable);
      if (tblExists) {
        const hasCycle = await db.schema.hasColumn(rTable, 'cycle_number');
        if (!hasCycle) {
          await db.schema.table(rTable, t => t.integer('cycle_number').notNullable().defaultTo(1));
          console.log(`✅ Added cycle_number column to ${rTable}`);
        }
      }
    }

    // 4-Cycle Student Submissions Audit Table
    const cycleSubmissionsExists = await db.schema.hasTable('global_student_cycle_submissions');
    if (!cycleSubmissionsExists) {
      await db.schema.createTable('global_student_cycle_submissions', table => {
        table.increments('id').primary();
        table.string('session_id', 50).notNullable();
        table.string('dept_id', 50).notNullable();
        table.string('student_usn', 50).notNullable();
        table.integer('cycle_number').notNullable().defaultTo(1);
        table.string('submission_id', 64).notNullable();
        table.timestamp('submitted_at').defaultTo(db.fn.now());
        table.unique(['session_id', 'student_usn', 'cycle_number'], 'uq_student_cycle_submission');
        table.index(['session_id', 'cycle_number'], 'idx_session_cycle_submissions');
        table.index(['student_usn'], 'idx_student_submissions_usn');
      });
      console.log('✅ Created missing global_student_cycle_submissions table in database');
    }

    // Cycle Checkpoint Ledger for Time-Travel Rollback & Audit
    const checkpointsExists = await db.schema.hasTable('global_session_cycle_checkpoints');
    if (!checkpointsExists) {
      await db.schema.createTable('global_session_cycle_checkpoints', table => {
        table.increments('checkpoint_id').primary();
        table.string('session_id', 50).notNullable();
        table.string('dept_id', 50).notNullable();
        table.integer('from_cycle').notNullable();
        table.integer('to_cycle').notNullable();
        table.string('turnout_at_advance', 20).nullable();
        table.text('snapshot_payload', 'longtext').nullable();
        table.timestamp('created_at').defaultTo(db.fn.now());
        table.timestamp('reverted_at').nullable();
        table.string('reverted_by', 64).nullable();
        table.index(['session_id', 'to_cycle'], 'idx_checkpoints_session');
      });
      console.log('✅ Created missing global_session_cycle_checkpoints table in database');
    }

    // Shelved Cycle Submissions Ledger (Conflict-aware multi-cycle isolation)
    const shelvedExists = await db.schema.hasTable('global_shelved_cycle_submissions');
    if (!shelvedExists) {
      await db.schema.createTable('global_shelved_cycle_submissions', table => {
        table.increments('shelf_id').primary();
        table.string('session_id', 50).notNullable();
        table.string('dept_id', 50).notNullable();
        table.integer('cycle_number').notNullable();
        table.string('student_usn', 50).notNullable();
        table.string('submission_id', 64).nullable();
        table.text('raw_feedback_payload', 'longtext').notNullable();
        table.timestamp('shelved_at').defaultTo(db.fn.now());
        table.timestamp('reintegrated_at').nullable();
        table.index(['session_id', 'cycle_number'], 'idx_shelved_session_cycle');
        table.index(['student_usn'], 'idx_shelved_usn');
      });
      console.log('✅ Created missing global_shelved_cycle_submissions table in database');
    }

    const logsExists = await db.schema.hasTable('global_department_activity_logs');
    if (logsExists) {
      await db.schema.hasColumn('global_department_activity_logs', 'status').then(async exists => {
        if (!exists) {
          await db.schema.table('global_department_activity_logs', t => t.string('status', 20).defaultTo('SUCCESS'));
          console.log('✅ Added missing status column to global_department_activity_logs');
        }
      });
      await safeAddIndex('global_department_activity_logs', 'idx_activity_dept_created', 'dept_id, created_at');
    }

    const deptExists = await db.schema.hasTable('department');
    if (deptExists) {
      await db.schema.hasColumn('department', 'feedback_min_time_sec').then(async exists => {
        if (!exists) {
          await db.schema.table('department', t => t.integer('feedback_min_time_sec').defaultTo(300));
          console.log('✅ Added missing feedback_min_time_sec column to department table');
        }
      });

      const hasLogo = await db.schema.hasColumn('department', 'logo_url');
      if (!hasLogo) {
        await db.schema.table('department', t => {
          t.string('logo_url', 500).nullable();
          t.string('brand_color', 24).nullable().defaultTo('#2563EB');
          t.string('brand_accent', 24).nullable().defaultTo('#1E40AF');
          t.text('logo_lqip').nullable();
        });
        console.log('✅ Added logo_url, brand_color, brand_accent, and logo_lqip columns to department table');
      }
    }

    const facultyExists = await db.schema.hasTable('global_faculty');
    if (facultyExists) {
      await db.schema.hasColumn('global_faculty', 'must_change_password').then(async exists => {
        if (!exists) {
          await db.schema.table('global_faculty', t => t.boolean('must_change_password').defaultTo(false));
          console.log('✅ Added missing must_change_password column to global_faculty');
        }
      });
    }

    // ------------------------------------------------------------------------
    // Deduplicate global_feedback_questions safely (zero rating loss) & enforce unique index
    // ------------------------------------------------------------------------
    const questionsExists = await db.schema.hasTable('global_feedback_questions');
    if (questionsExists) {
      try {
        const [rows] = await db.raw('SELECT question_id, dept_id, question_text FROM global_feedback_questions ORDER BY dept_id, question_id');
        const seenCanonical = new Map();
        const duplicateEntries = [];
        for (const r of rows) {
          const cleanDept = String(r.dept_id || '').trim().toUpperCase();
          const key = cleanDept + '||' + String(r.question_text || '').trim().toUpperCase();
          if (seenCanonical.has(key)) {
            duplicateEntries.push({
              duplicateId: r.question_id,
              canonicalId: seenCanonical.get(key),
              dept_id: r.dept_id
            });
          } else {
            seenCanonical.set(key, r.question_id);
          }
        }
        if (duplicateEntries.length > 0) {
          await db.transaction(async (trx) => {
            for (const dup of duplicateEntries) {
              // Remap any historical ratings from duplicate question_id to canonical question_id BEFORE deleting
              // to prevent ON DELETE CASCADE (fk_gsf_question_99) from deleting existing student ratings.
              await trx('global_student_feedback')
                .where({ question_id: dup.duplicateId })
                .whereRaw('UPPER(TRIM(dept_id)) = ?', [String(dup.dept_id || '').trim().toUpperCase()])
                .update({ question_id: dup.canonicalId });

              await trx('global_feedback_questions')
                .where({ question_id: dup.duplicateId, dept_id: dup.dept_id })
                .del();
            }
          });
          console.log(`🧹 [Questions Deduplication] Safely remapped ratings and purged ${duplicateEntries.length} duplicate questions: [${duplicateEntries.map(d => d.duplicateId).join(', ')}]`);
        }
      } catch (dedupErr) {
        console.warn('[Questions Deduplication] Notice:', dedupErr.message);
      }
      await safeAddUniqueIndex('global_feedback_questions', 'idx_unique_dept_question', 'dept_id, question_text(191)');
    }

    // ------------------------------------------------------------------------
    // Per-Cycle Student Participation State Tracking
    // ------------------------------------------------------------------------
    const cycleTrackingExists = await db.schema.hasTable('global_student_cycle_tracking');
    if (!cycleTrackingExists) {
      await db.schema.createTable('global_student_cycle_tracking', (table) => {
        table.increments('id').primary();
        table.string('session_id', 50).notNullable();
        table.string('dept_id', 50).notNullable();
        table.string('student_usn', 50).notNullable();
        table.integer('cycle_number').notNullable().defaultTo(1);
        table.enu('status', ['missing', 'pending', 'done']).defaultTo('missing');
        table.timestamp('first_login_at').nullable();
        table.timestamp('completed_at').nullable();
        table.timestamp('created_at').defaultTo(db.fn.now());
        table.unique(['session_id', 'student_usn', 'cycle_number'], 'idx_session_student_cycle');
      });
      console.log('✅ Created missing global_student_cycle_tracking table in database');
    }
    await safeAddIndex('global_student_cycle_tracking', 'idx_track_session_cycle', 'session_id, cycle_number');
    await safeAddIndex('global_student_cycle_tracking', 'idx_track_student', 'student_usn');
    await safeAddIndex('global_student_cycle_tracking', 'idx_track_status', 'session_id, cycle_number, status');

    // Auto-seed / backfill global_student_cycle_tracking for all existing active/inactive sessions
    // Preserves legacy 'done' & 'pending' flags on global_students for pre-upgrade sessions.
    try {
      const activeSessions = await db('global_sessions').select('session_id', 'dept_id', 'sem', 'section', 'current_cycle');
      for (const sess of activeSessions) {
        const curCycle = sess.current_cycle || 1;
        const students = await db('global_students')
          .whereRaw('UPPER(dept_id) = ? AND sem = ? AND UPPER(TRIM(section)) = ?', [
            sess.dept_id.toUpperCase(), sess.sem, String(sess.section).trim().toUpperCase()
          ])
          .select('usn', 'session_id', 'feedback_given');

        const existingSubCountRow = await db('global_student_cycle_submissions')
          .where({ session_id: sess.session_id })
          .count('* as cnt')
          .first();
        const isLegacyPreCycleSession = parseInt(existingSubCountRow?.cnt, 10) === 0 && curCycle === 1;
        
        for (let c = 1; c <= curCycle; c++) {
          const completedSubmissions = await db('global_student_cycle_submissions')
            .where({ session_id: sess.session_id, cycle_number: c })
            .select('student_usn', 'submitted_at');
          const completedMap = new Map(
            completedSubmissions.map(s => [String(s.student_usn).trim().toUpperCase(), s.submitted_at])
          );

          const legacySubmissionsToInsert = [];
          const batch = students.map(st => {
            const usnKey = String(st.usn).trim().toUpperCase();
            const hasSubRecord = completedMap.has(usnKey);
            const isLegacyEligible = isLegacyPreCycleSession && c === 1 && st.session_id === sess.session_id;
            const isLegacyDone = isLegacyEligible && st.feedback_given === 'done';
            const isLegacyPending = isLegacyEligible && st.feedback_given === 'pending';

            const status = (hasSubRecord || isLegacyDone)
              ? 'done'
              : isLegacyPending
                ? 'pending'
                : 'missing';

            if (isLegacyDone && !hasSubRecord) {
              legacySubmissionsToInsert.push({
                session_id: sess.session_id,
                dept_id: sess.dept_id,
                student_usn: st.usn,
                cycle_number: c,
                submission_id: `LEGACY_MIGRATION_${sess.session_id}_C${c}_${st.usn}`
              });
            }

            return {
              session_id: sess.session_id,
              dept_id: sess.dept_id,
              student_usn: st.usn,
              cycle_number: c,
              status,
              first_login_at: status === 'pending' ? db.fn.now() : null,
              completed_at: hasSubRecord ? completedMap.get(usnKey) : (isLegacyDone ? db.fn.now() : null)
            };
          });

          if (legacySubmissionsToInsert.length > 0) {
            await db('global_student_cycle_submissions')
              .insert(legacySubmissionsToInsert)
              .onConflict(['session_id', 'student_usn', 'cycle_number'])
              .ignore();
          }

          if (batch.length > 0) {
            await db('global_student_cycle_tracking')
              .insert(batch)
              .onConflict(['session_id', 'student_usn', 'cycle_number'])
              .ignore();
          }
        }
      }
    } catch (backfillErr) {
      console.warn('[Tracking Backfill] Notice:', backfillErr.message);
    }
    return { ok: true };
  } catch (err) {
    console.error('ensurePerformanceIndexes error:', err.message);
    return { ok: false, error: err.message };
  }
}
const ensureReady = ensurePerformanceIndexes();

db.ensureReady = ensureReady;
db.ensurePerformanceIndexes = ensurePerformanceIndexes;
module.exports = db;
