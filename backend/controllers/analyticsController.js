const db = require('../config/db');

const getDepartmentAnalytics = async (req, res) => {
  const { dept_id } = req.params;
  if (!dept_id) {
    return res.status(400).json({ error: "Department ID is required" });
  }

  const cleanDeptId = String(dept_id).trim().toUpperCase();

  try {
    const avgResult = await db('global_student_feedback')
      .whereRaw('UPPER(TRIM(dept_id)) = ?', [cleanDeptId])
      .andWhere('is_genuine', true)
      .avg('rating as avg_rating')
      .first();

    const completedResult = await db('global_students')
      .whereRaw('UPPER(TRIM(dept_id)) = ? AND feedback_given = ?', [cleanDeptId, 'done'])
      .count('* as completed_feedbacks')
      .first();

    const totalResult = await db('global_students')
      .whereRaw('UPPER(TRIM(dept_id)) = ?', [cleanDeptId])
      .count('* as total_students')
      .first();

    const trendRows = await db('global_student_feedback as sf')
      .join('global_sessions as s', function() {
        this.on(db.raw('UPPER(TRIM(sf.session_id)) = UPPER(TRIM(s.session_id))'))
          .andOn(db.raw('UPPER(TRIM(sf.dept_id)) = UPPER(TRIM(s.dept_id))'));
      })
      .whereRaw('UPPER(TRIM(sf.dept_id)) = ?', [cleanDeptId])
      .andWhere('sf.is_genuine', true)
      .andWhere('sf.created_at', '>=', db.raw('DATE_SUB(CURDATE(), INTERVAL 6 DAY)'))
      .select(
        db.raw("DATE_FORMAT(sf.created_at, '%a') as name"),
        db.raw("COUNT(DISTINCT COALESCE(sf.submission_id, sf.created_at)) as submissions")
      )
      .groupByRaw("DATE(sf.created_at), DATE_FORMAT(sf.created_at, '%a')")
      .orderByRaw('DATE(sf.created_at) ASC');

    res.json({
      avgRating: avgResult?.avg_rating ? parseFloat(avgResult.avg_rating).toFixed(2) : "0.00",
      totalSubmitted: completedResult?.completed_feedbacks || 0,
      totalStudents: totalResult?.total_students || 0,
      trendData: trendRows || []
    });
  } catch (err) {
    console.error("Analytics Error:", err);
    res.status(500).json({ error: "Failed to fetch analytics" });
  }
};

const getFacultyAnalytics = async (req, res) => {
  const { faculty_id } = req.params;
  const { course_id, sem, section, cycle } = req.query;
  const { role, faculty_id: session_faculty_id, dept_id: session_dept_id } = req.session || {};

  if (!faculty_id || typeof faculty_id !== 'string') {
    return res.status(400).json({ error: "Invalid faculty ID" });
  }

  const cleanFacultyId = faculty_id.trim();
  const cleanCourseId = course_id ? String(course_id).trim().toUpperCase() : null;
  const cleanSem = sem != null && sem !== '' && !isNaN(Number(sem)) ? Number(sem) : null;
  const cleanSection = section ? String(section).trim().toUpperCase() : null;
  const hasScopedFilter = cleanCourseId && cleanSem && cleanSection;

  const cycleNum = parseInt(cycle, 10);
  const hasCycleFilter = !isNaN(cycleNum) && cycleNum >= 1 && cycleNum <= 4;

  // BOLA Defense: Faculty can strictly ONLY access their own evaluation analytics
  if (role === 'faculty') {
    if (!session_faculty_id || session_faculty_id.toLowerCase() !== cleanFacultyId.toLowerCase()) {
      return res.status(403).json({ 
        error: "Forbidden: You are strictly authorized to view your own performance analytics only." 
      });
    }
  }

  try {
    // 0. Auto-resolve Faculty Record & Department
    const facultyRecord = await db('global_faculty')
      .whereRaw('LOWER(faculty_id) = ?', [cleanFacultyId.toLowerCase()])
      .first();

    if (!facultyRecord) {
      return res.status(404).json({ error: `Faculty member '${cleanFacultyId}' not found` });
    }

    // BOLA Defense: Department HODs can strictly ONLY view analytics for faculty in their own department
    if (role === 'department') {
      if (!session_dept_id || session_dept_id.toUpperCase() !== (facultyRecord.dept_id || '').toUpperCase()) {
        return res.status(403).json({ 
          error: "Forbidden: Cross-department faculty performance access is strictly prohibited." 
        });
      }
    }

    const effectiveDeptId = (role === 'department' ? session_dept_id : (facultyRecord.dept_id || '')).trim();

    const applyScorecardFilter = (query) => {
      if (hasScopedFilter) {
        query.andWhere(function() {
          this.whereRaw('UPPER(TRIM(sc.course_id)) = ?', [cleanCourseId])
            .andWhere('s.sem', cleanSem)
            .andWhereRaw('UPPER(TRIM(s.section)) = ?', [cleanSection]);
        });
      }
      if (hasCycleFilter) {
        query.andWhere('sc.cycle_number', cycleNum);
      }
    };

    // 0b. Faculty Profile
    const profile = await db('global_faculty as f')
      .leftJoin('department as d', db.raw('UPPER(f.dept_id) = UPPER(d.dept_id)'))
      .whereRaw('LOWER(f.faculty_id) = ?', [cleanFacultyId.toLowerCase()])
      .select('f.faculty_id', 'f.name', 'f.email', 'f.position as designation', 'd.dept_name', 'f.dept_id', 'f.joining_date', 'f.dob', 'f.profile_picture_url')
      .first();

    // 1. Overall Stats
    let statsQuery = db('global_faculty_scorecards as sc')
      .leftJoin('global_sessions as s', function() {
        this.on('sc.session_id', '=', 's.session_id').andOn(db.raw('UPPER(sc.dept_id) = UPPER(s.dept_id)'));
      })
      .whereRaw('LOWER(sc.faculty_id) = ?', [cleanFacultyId.toLowerCase()])
      .select(
        db.raw('ROUND(COALESCE(SUM(sc.total_score_sum) / NULLIF(SUM(sc.ratings_count), 0), 0), 2) as avg_rating'),
        db.raw('COALESCE(SUM(sc.ratings_count), 0) as total_feedback')
      );
      
    if (effectiveDeptId) {
      statsQuery = statsQuery.andWhereRaw('UPPER(sc.dept_id) = UPPER(?)', [effectiveDeptId]);
    }
    applyScorecardFilter(statsQuery);
    const stats = await statsQuery.first();

    // 2. Rating Distribution
    let distQuery = db('global_faculty_scorecards as sc')
      .leftJoin('global_sessions as s', function() {
        this.on('sc.session_id', '=', 's.session_id').andOn(db.raw('UPPER(sc.dept_id) = UPPER(s.dept_id)'));
      })
      .whereRaw('LOWER(sc.faculty_id) = ?', [cleanFacultyId.toLowerCase()])
      .select(
        db.raw('COALESCE(SUM(sc.excellent_count), 0) as excellent'),
        db.raw('COALESCE(SUM(sc.good_count), 0) as good'),
        db.raw('COALESCE(SUM(sc.average_count), 0) as average'),
        db.raw('COALESCE(SUM(sc.poor_count), 0) as poor')
      );
      
    if (effectiveDeptId) {
      distQuery = distQuery.andWhereRaw('UPPER(sc.dept_id) = UPPER(?)', [effectiveDeptId]);
    }
    applyScorecardFilter(distQuery);
    const distribution = await distQuery.first();

    // 3. Trend Data
    let trendQuery = db('global_faculty_scorecards as sc')
      .join('global_sessions as s', function() {
        this.on('sc.session_id', '=', 's.session_id').andOn(db.raw('UPPER(sc.dept_id) = UPPER(s.dept_id)'));
      })
      .whereRaw('LOWER(sc.faculty_id) = ?', [cleanFacultyId.toLowerCase()])
      .select('s.sem', db.raw('ROUND(COALESCE(SUM(sc.total_score_sum) / NULLIF(SUM(sc.ratings_count), 0), 0), 2) as avg_rating'))
      .groupBy('s.sem')
      .orderBy('s.sem', 'asc');
      
    if (effectiveDeptId) {
      trendQuery = trendQuery.andWhereRaw('UPPER(sc.dept_id) = UPPER(?)', [effectiveDeptId]);
    }
    applyScorecardFilter(trendQuery);
    const trendData = await trendQuery;

    // 4. Question-level breakdown (Composite key join on question_id + dept_id)
    let radarQuery = db('global_student_feedback as sf')
      .join('global_feedback_questions as q', function() {
        this.on('sf.question_id', '=', 'q.question_id').andOn(db.raw('UPPER(sf.dept_id) = UPPER(q.dept_id)'));
      })
      .leftJoin('global_sessions as s', function() {
        this.on('sf.session_id', '=', 's.session_id').andOn(db.raw('UPPER(sf.dept_id) = UPPER(s.dept_id)'));
      })
      .whereRaw('LOWER(sf.faculty_id) = ? AND sf.is_genuine = 1', [cleanFacultyId.toLowerCase()])
      .select('q.question_text as question', db.raw('ROUND(COALESCE(AVG(sf.rating), 0), 2) as avg_rating'))
      .groupBy('sf.question_id', 'q.question_text');

    if (hasScopedFilter) {
      radarQuery = radarQuery.andWhere(function() {
        this.whereRaw('UPPER(TRIM(sf.course_id)) = ?', [cleanCourseId])
          .andWhere('s.sem', cleanSem)
          .andWhereRaw('UPPER(TRIM(s.section)) = ?', [cleanSection]);
      });
    }

    if (effectiveDeptId) {
      radarQuery = radarQuery.andWhereRaw('UPPER(sf.dept_id) = UPPER(?)', [effectiveDeptId]);
    }
    if (hasCycleFilter) {
      radarQuery = radarQuery.andWhere('sf.cycle_number', cycleNum);
    }
    const radarData = await radarQuery;

    // 5. Subject-level breakdown (Includes section filterClause)
    let subjectQuery = db('global_faculty_scorecards as sc')
      .join('global_course as c', function() {
        this.on(db.raw('UPPER(TRIM(sc.course_id)) = UPPER(TRIM(c.course_code))'))
          .andOn(db.raw('UPPER(TRIM(sc.dept_id)) = UPPER(TRIM(c.dept_id))'));
      })
      .leftJoin('global_sessions as s', function() {
        this.on('sc.session_id', '=', 's.session_id').andOn(db.raw('UPPER(sc.dept_id) = UPPER(s.dept_id)'));
      })
      .whereRaw('LOWER(sc.faculty_id) = ?', [cleanFacultyId.toLowerCase()])
      .select('c.course_name', 'c.course_code', db.raw('ROUND(COALESCE(SUM(sc.total_score_sum) / NULLIF(SUM(sc.ratings_count), 0), 0), 2) as avg_rating'))
      .groupBy('sc.course_id', 'c.course_name', 'c.course_code');
      
    if (effectiveDeptId) {
      subjectQuery = subjectQuery.andWhereRaw('UPPER(sc.dept_id) = UPPER(?)', [effectiveDeptId]);
    }
    applyScorecardFilter(subjectQuery);
    const subjectData = await subjectQuery;

    // 6. Assigned Subjects & Student Participation (Resilient to section trailing spaces & case)
    let assignQuery = db('global_assign as a')
      .join('global_course as c', function() {
        this.on(db.raw('UPPER(TRIM(a.course_code)) = UPPER(TRIM(c.course_code))'))
          .andOn(db.raw('UPPER(TRIM(a.dept_id)) = UPPER(TRIM(c.dept_id))'));
      })
      .whereRaw('UPPER(TRIM(a.faculty_id)) = ?', [cleanFacultyId.toUpperCase()])
      .select(
        'a.course_code', 'c.course_id', 'c.course_name', 'a.sem', 'a.section',
        db.raw(`(SELECT COUNT(*) FROM global_students s WHERE s.sem = a.sem AND UPPER(TRIM(s.section)) = UPPER(TRIM(a.section)) AND s.session_id IS NOT NULL AND UPPER(TRIM(s.dept_id)) = UPPER(TRIM(?))) as total_students`, [effectiveDeptId || '']),
        hasCycleFilter
          ? db.raw(`(SELECT COUNT(DISTINCT sub.student_usn) FROM global_student_cycle_submissions sub JOIN global_students s ON sub.student_usn = s.usn AND sub.session_id = s.session_id WHERE s.sem = a.sem AND UPPER(TRIM(s.section)) = UPPER(TRIM(a.section)) AND sub.cycle_number = ? AND UPPER(TRIM(sub.dept_id)) = UPPER(TRIM(?))) as completed_students`, [cycleNum, effectiveDeptId || ''])
          : db.raw(`(SELECT COUNT(*) FROM global_students s WHERE s.sem = a.sem AND UPPER(TRIM(s.section)) = UPPER(TRIM(a.section)) AND s.feedback_given = 'done' AND s.session_id IS NOT NULL AND UPPER(TRIM(s.dept_id)) = UPPER(TRIM(?))) as completed_students`, [effectiveDeptId || ''])
      );

    if (effectiveDeptId) {
      assignQuery = assignQuery.andWhereRaw('UPPER(TRIM(a.dept_id)) = UPPER(TRIM(?))', [effectiveDeptId]);
    }
    const assignedSubjects = await assignQuery;

    // Active sessions (Resilient to section trailing spaces & case)
    let activeSessionsQuery = db('global_assign as a')
      .join('global_sessions as s', function() {
        this.on('a.sem', '=', 's.sem')
          .andOn(db.raw('UPPER(TRIM(a.section)) = UPPER(TRIM(s.section))'))
          .andOn(db.raw('UPPER(TRIM(a.dept_id)) = UPPER(TRIM(s.dept_id))'));
      })
      .whereRaw('UPPER(TRIM(a.faculty_id)) = ? AND s.status = ?', [cleanFacultyId.toUpperCase(), 'active'])
      .select(db.raw('COUNT(DISTINCT a.sem, a.section) as active_sessions'));

    if (effectiveDeptId) {
      activeSessionsQuery = activeSessionsQuery.andWhereRaw('UPPER(TRIM(a.dept_id)) = UPPER(TRIM(?))', [effectiveDeptId]);
    }
    const activeSessions = await activeSessionsQuery.first();

    res.json({
      profile: profile || { 
        name: facultyRecord?.name || 'Faculty Member', 
        email: facultyRecord?.email || 'N/A', 
        dept_name: effectiveDeptId || 'Department', 
        faculty_id: facultyRecord?.faculty_id || cleanFacultyId,
        designation: facultyRecord?.position || 'Faculty'
      },
      avgRating: stats?.avg_rating ? parseFloat(stats.avg_rating).toFixed(2) : "0.00",
      totalFeedback: stats?.total_feedback || 0,
      distribution: {
        excellent: parseInt(distribution?.excellent, 10) || 0,
        good: parseInt(distribution?.good, 10) || 0,
        average: parseInt(distribution?.average, 10) || 0,
        poor: parseInt(distribution?.poor, 10) || 0
      },
      trendData: trendData || [],
      radarData: radarData || [],
      subjectData: subjectData || [],
      assignedSubjects: assignedSubjects || [],
      activeSessionsCount: activeSessions?.active_sessions || 0,
      currentCycle: hasCycleFilter ? cycleNum : 'all'
    });

  } catch (err) {
    console.error("Faculty Analytics Error:", err);
    res.status(500).json({ error: "Error fetching faculty analytics" });
  }
};

const CYCLE_METADATA = [
  { cycle: 1, name: 'Post IA-1', code: 'IA-1' },
  { cycle: 2, name: 'Post IA-2', code: 'IA-2' },
  { cycle: 3, name: 'Post IA-3', code: 'IA-3' },
  { cycle: 4, name: 'Semester-End Exit', code: 'Exit' }
];

const getFacultyCycleTrends = async (req, res) => {
  const { faculty_id } = req.params;
  const { course_id, sem, section } = req.query;
  const { role, faculty_id: session_faculty_id, dept_id: session_dept_id } = req.session || {};

  if (!faculty_id || typeof faculty_id !== 'string') {
    return res.status(400).json({ error: "Invalid faculty ID" });
  }

  const cleanFacultyId = faculty_id.trim();
  const cleanCourseId = course_id ? String(course_id).trim().toUpperCase() : null;
  const cleanSem = sem != null && sem !== '' && !isNaN(Number(sem)) ? Number(sem) : null;
  const cleanSection = section ? String(section).trim().toUpperCase() : null;
  const hasScopedFilter = cleanCourseId && cleanSem && cleanSection;

  if (role === 'faculty') {
    if (!session_faculty_id || session_faculty_id.toLowerCase() !== cleanFacultyId.toLowerCase()) {
      return res.status(403).json({ 
        error: "Forbidden: You are strictly authorized to view your own performance analytics only." 
      });
    }
  }

  try {
    const facultyRecord = await db('global_faculty')
      .whereRaw('LOWER(faculty_id) = ?', [cleanFacultyId.toLowerCase()])
      .first();

    if (!facultyRecord) {
      return res.status(404).json({ error: `Faculty member '${cleanFacultyId}' not found` });
    }

    if (role === 'department') {
      if (!session_dept_id || session_dept_id.toUpperCase() !== (facultyRecord.dept_id || '').toUpperCase()) {
        return res.status(403).json({ 
          error: "Forbidden: Cross-department faculty performance access is strictly prohibited." 
        });
      }
    }

    const effectiveDeptId = (role === 'department' ? session_dept_id : (facultyRecord.dept_id || '')).trim();

    // 1. Cycle Scorecards progression (1 through 4)
    let scorecardsQuery = db('global_faculty_scorecards as sc')
      .leftJoin('global_sessions as s', function() {
        this.on('sc.session_id', '=', 's.session_id').andOn(db.raw('UPPER(sc.dept_id) = UPPER(s.dept_id)'));
      })
      .whereRaw('LOWER(sc.faculty_id) = ?', [cleanFacultyId.toLowerCase()]);

    if (effectiveDeptId) {
      scorecardsQuery = scorecardsQuery.andWhereRaw('UPPER(sc.dept_id) = UPPER(?)', [effectiveDeptId]);
    }
    if (hasScopedFilter) {
      scorecardsQuery = scorecardsQuery.andWhere(function() {
        this.whereRaw('UPPER(TRIM(sc.course_id)) = ?', [cleanCourseId])
          .andWhere('s.sem', cleanSem)
          .andWhereRaw('UPPER(TRIM(s.section)) = ?', [cleanSection]);
      });
    }

    const cycleRows = await scorecardsQuery
      .select(
        'sc.cycle_number',
        db.raw('ROUND(COALESCE(SUM(sc.total_score_sum) / NULLIF(SUM(sc.ratings_count), 0), 0), 2) as avg_rating'),
        db.raw('COALESCE(SUM(sc.ratings_count), 0) as total_feedback'),
        db.raw('COALESCE(SUM(sc.excellent_count), 0) as excellent'),
        db.raw('COALESCE(SUM(sc.good_count), 0) as good'),
        db.raw('COALESCE(SUM(sc.average_count), 0) as average'),
        db.raw('COALESCE(SUM(sc.poor_count), 0) as poor')
      )
      .groupBy('sc.cycle_number')
      .orderBy('sc.cycle_number', 'asc');

    // 2. Question-level breakdown across all 4 cycles
    let questionQuery = db('global_feedback_questions as q')
      .leftJoin('global_student_feedback as sf', function() {
        this.on('q.question_id', '=', 'sf.question_id')
          .andOn(db.raw('UPPER(q.dept_id) = UPPER(sf.dept_id)'))
          .andOn(db.raw('LOWER(sf.faculty_id) = ?', [cleanFacultyId.toLowerCase()]))
          .andOn('sf.is_genuine', '=', 1);
      })
      .leftJoin('global_sessions as s', function() {
        this.on('sf.session_id', '=', 's.session_id').andOn(db.raw('UPPER(sf.dept_id) = UPPER(s.dept_id)'));
      })
      .whereRaw('UPPER(TRIM(q.dept_id)) = UPPER(TRIM(?))', [effectiveDeptId || '']);

    if (hasScopedFilter) {
      questionQuery = questionQuery.andWhere(function() {
        this.whereNull('sf.session_id')
          .orWhere(function() {
            this.whereRaw('UPPER(TRIM(sf.course_id)) = ?', [cleanCourseId])
              .andWhere('s.sem', cleanSem)
              .andWhereRaw('UPPER(TRIM(s.section)) = ?', [cleanSection]);
          });
      });
    }

    const questionRows = await questionQuery
      .select(
        'q.question_id',
        'q.question_text',
        db.raw('ROUND(COALESCE(AVG(CASE WHEN sf.cycle_number = 1 THEN sf.rating END), 0), 2) as c1_avg'),
        db.raw('ROUND(COALESCE(AVG(CASE WHEN sf.cycle_number = 2 THEN sf.rating END), 0), 2) as c2_avg'),
        db.raw('ROUND(COALESCE(AVG(CASE WHEN sf.cycle_number = 3 THEN sf.rating END), 0), 2) as c3_avg'),
        db.raw('ROUND(COALESCE(AVG(CASE WHEN sf.cycle_number = 4 THEN sf.rating END), 0), 2) as c4_avg'),
        db.raw('ROUND(COALESCE(AVG(sf.rating), 0), 2) as overall_avg'),
        db.raw('COUNT(sf.rating) as total_responses')
      )
      .groupBy('q.question_id', 'q.question_text')
      .orderBy('q.question_id', 'asc');

    // Assemble cycle cards & trend data
    const cycles = CYCLE_METADATA.map(meta => {
      const found = cycleRows.find(r => Number(r.cycle_number) === meta.cycle);
      const rating = found && parseFloat(found.avg_rating) > 0 ? parseFloat(found.avg_rating) : null;
      return {
        cycle: meta.cycle,
        name: meta.name,
        code: meta.code,
        avg_rating: rating,
        total_feedback: found ? parseInt(found.total_feedback, 10) : 0,
        has_data: rating !== null,
        distribution: {
          excellent: found ? parseInt(found.excellent, 10) : 0,
          good: found ? parseInt(found.good, 10) : 0,
          average: found ? parseInt(found.average, 10) : 0,
          poor: found ? parseInt(found.poor, 10) : 0
        }
      };
    });

    // Compute delta per question (latest cycle minus earliest active cycle)
    const questions = questionRows.map(q => {
      const c1 = parseFloat(q.c1_avg) || 0;
      const c2 = parseFloat(q.c2_avg) || 0;
      const c3 = parseFloat(q.c3_avg) || 0;
      const c4 = parseFloat(q.c4_avg) || 0;
      const overall = parseFloat(q.overall_avg) || 0;

      const activeRatings = [
        { cycle: 1, val: c1 },
        { cycle: 2, val: c2 },
        { cycle: 3, val: c3 },
        { cycle: 4, val: c4 }
      ].filter(x => x.val > 0);

      let delta = 0;
      if (activeRatings.length >= 2) {
        delta = Number((activeRatings[activeRatings.length - 1].val - activeRatings[0].val).toFixed(2));
      }

      return {
        question_id: q.question_id,
        question_text: q.question_text,
        c1_avg: c1 > 0 ? c1.toFixed(2) : "-",
        c2_avg: c2 > 0 ? c2.toFixed(2) : "-",
        c3_avg: c3 > 0 ? c3.toFixed(2) : "-",
        c4_avg: c4 > 0 ? c4.toFixed(2) : "-",
        overall_avg: overall > 0 ? overall.toFixed(2) : "-",
        delta: delta,
        total_responses: parseInt(q.total_responses, 10) || 0
      };
    });

    const activeCycles = cycles.filter(c => c.has_data);
    const overallAvg = activeCycles.length > 0 
      ? Number((activeCycles.reduce((sum, c) => sum + c.avg_rating, 0) / activeCycles.length).toFixed(2))
      : 0;

    const netImprovement = activeCycles.length >= 2
      ? Number((activeCycles[activeCycles.length - 1].avg_rating - activeCycles[0].avg_rating).toFixed(2))
      : 0;

    const trendline = cycles
      .filter(c => c.has_data)
      .map(c => ({
        cycle: `Cycle ${c.cycle}`,
        name: c.name,
        code: c.code,
        rating: c.avg_rating
      }));

    res.json({
      faculty: {
        faculty_id: facultyRecord.faculty_id,
        name: facultyRecord.name,
        dept_id: effectiveDeptId
      },
      cycles,
      questions,
      trendline,
      summary: {
        overall_avg: overallAvg,
        net_improvement: netImprovement,
        active_cycles_count: activeCycles.length,
        total_feedback: cycles.reduce((sum, c) => sum + c.total_feedback, 0)
      }
    });
  } catch (err) {
    console.error("Cycle Trends Error:", err);
    res.status(500).json({ error: "Failed to fetch cycle trends" });
  }
};

const getTopFaculties = async (req, res) => {
  try {
    const dept_id = req.session?.dept_id;
    const cleanDeptId = dept_id ? String(dept_id).trim().toUpperCase() : null;

    let query = db('global_faculty as f')
      .join('global_assign as fc', function() {
        this.on(db.raw('UPPER(TRIM(f.faculty_id)) = UPPER(TRIM(fc.faculty_id))'))
          .andOn(db.raw('UPPER(TRIM(f.dept_id)) = UPPER(TRIM(fc.dept_id))'));
      })
      .join('global_course as c', function() {
        this.on(db.raw('UPPER(TRIM(fc.course_code)) = UPPER(TRIM(c.course_code))'))
          .andOn(db.raw('UPPER(TRIM(fc.dept_id)) = UPPER(TRIM(c.dept_id))'));
      })
      .join('global_student_feedback as fr', function() {
        this.on(db.raw('UPPER(TRIM(fr.faculty_id)) = UPPER(TRIM(f.faculty_id))'))
          .andOn(db.raw('UPPER(TRIM(fr.course_id)) = UPPER(TRIM(c.course_code))'))
          .andOn(db.raw('UPPER(TRIM(fr.dept_id)) = UPPER(TRIM(f.dept_id))'))
          .andOn('fr.is_genuine', '=', 1);
      })
      .join('global_sessions as s', function() {
        this.on(db.raw('UPPER(TRIM(fr.session_id)) = UPPER(TRIM(s.session_id))'))
          .andOn(db.raw('UPPER(TRIM(fr.dept_id)) = UPPER(TRIM(s.dept_id))'));
      })
      .select(
        'f.faculty_id', 'f.name', 'f.email', 'f.dept_id as dept_name',
        'c.course_name', 'c.course_code', 's.sem', 's.section',
        db.raw('ROUND(COALESCE(AVG(fr.rating), 0), 2) AS avg_rating')
      )
      .groupBy('f.faculty_id', 'f.name', 'f.email', 'f.dept_id', 'c.course_name', 'c.course_code', 's.sem', 's.section')
      .orderBy('avg_rating', 'desc');

    if (cleanDeptId) {
      query = query.whereRaw('UPPER(TRIM(f.dept_id)) = ?', [cleanDeptId]);
    }

    const rows = await query;

    // Get top 1 faculty per department (or section/course if scoped)
    const seenDept = new Set();
    const top = [];

    for (const r of rows) {
      if (!seenDept.has(r.dept_name)) {
        top.push(r);
        seenDept.add(r.dept_name);
      }
      if (top.length === 2) break; // keep the logic
    }

    return res.json(top);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error fetching top faculties" });
  }
};

const getStudentRoster = async (req, res) => {
  const { dept_id, sem, section } = req.params;
  const { role, faculty_id, dept_id: session_dept_id } = req.session || {};
  
  try {
    // If faculty, verify they belong to this department and teach this semester/section
    if (role === 'faculty') {
      if (session_dept_id && session_dept_id.toUpperCase() !== dept_id.toUpperCase()) {
        return res.status(403).json({ error: "Forbidden: Cannot access student rosters outside your department" });
      }

      const assignment = await db('global_assign')
        .where({
          faculty_id,
          dept_id,
          sem,
          section
        })
        .first();

      if (!assignment) {
        return res.status(403).json({ error: "Forbidden: You are only permitted to view student rosters for classes you teach" });
      }
    } else if (role === 'department') {
      if (session_dept_id && session_dept_id.toUpperCase() !== dept_id.toUpperCase()) {
        return res.status(403).json({ error: "Forbidden: Cross-department access strictly prohibited" });
      }
    } else if (role !== 'admin') {
      return res.status(403).json({ error: "Forbidden: Unauthorized access" });
    }

    const students = await db('global_students')
      .where({ dept_id, sem, section })
      .select('usn', 'name', 'feedback_given', 'session_id')
      .orderBy('usn', 'asc');
      
    res.json(students);
  } catch (err) {
    console.error("Error fetching student roster:", err);
    res.status(500).json({ error: "Failed to fetch student roster" });
  }
};

module.exports = {
  getDepartmentAnalytics,
  getFacultyAnalytics,
  getFacultyCycleTrends,
  getTopFaculties,
  getStudentRoster
};
