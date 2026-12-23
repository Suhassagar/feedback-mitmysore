const db = require('../config/db');
const bcrypt = require('bcrypt');
const { logActivity } = require('../utils/logger');
const { validateMagicBytes } = require('../utils/imageProcessor');
const { resolveOnboardingPassword } = require('../utils/credentialGenerator');
const cloudinary = require('cloudinary').v2;

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME?.trim(),
  api_key: process.env.CLOUDINARY_API_KEY?.trim(),
  api_secret: process.env.CLOUDINARY_API_SECRET?.trim(),
});

//=========================================================
// Add Faculty (Admin/Department)
//=========================================================
const addFaculty = async (req, res) => {
  let { faculty_id, name, email, dept_id } = req.body;
  if (faculty_id) faculty_id = faculty_id.toUpperCase();
  if (dept_id) dept_id = dept_id.toUpperCase();

  try {
    const resolvedPwd = resolveOnboardingPassword(req.body.password, 'DEFAULT_FACULTY_PASSWORD');
    const defaultPassword = await bcrypt.hash(resolvedPwd.password, 10);

    // Insert into global_faculty
    await db('global_faculty').insert({
      faculty_id,
      dept_id,
      name,
      email,
      password: defaultPassword,
      must_change_password: true
    });

    // Sync with global_directory
    await db('global_directory')
      .insert({ user_id: email, role: 'faculty', dept_id })
      .onConflict('user_id').ignore();

    if (dept_id) {
      await logActivity(req, dept_id, 'CREATE', 'FACULTY', `Added faculty ${name || faculty_id} (${faculty_id})`);
    }

    res.json({
      success: true,
      ...(resolvedPwd.isGenerated ? { generated_password: resolvedPwd.password } : {})
    });
  } catch (err) {
    console.error("Error adding faculty:", err);
    res.status(500).json({ success: false, message: "Database error" });
  }
};

//=========================================================
// Faculty Registration (Public)
//=========================================================
const registerFaculty = async (req, res) => {
  let { faculty_id, name, email, dept_id } = req.body;

  if (!faculty_id || !name || !email || !dept_id)
    return res.json({ success: false, message: "All fields required" });

  faculty_id = faculty_id.toUpperCase();
  if (dept_id) dept_id = dept_id.toUpperCase();

  try {
    const cleanEmail = String(email).trim().toLowerCase();
    const cleanFid = String(faculty_id).trim().toUpperCase();

    const existingFaculty = await db('global_faculty')
      .whereRaw('UPPER(faculty_id) = ? OR LOWER(email) = ?', [cleanFid, cleanEmail])
      .first();

    const existingPending = await db('global_pending_faculty_registrations')
      .whereRaw('UPPER(faculty_id) = ? OR LOWER(email) = ?', [cleanFid, cleanEmail])
      .first();

    if (existingFaculty || existingPending) {
      return res.status(409).json({ 
        success: false, 
        message: "Registration could not be completed with the provided credentials. If you already have an account, please log in or contact your department HOD." 
      });
    }

    await db('global_pending_faculty_registrations').insert({
      faculty_id: cleanFid, name: name.trim(), email: cleanEmail, dept_id
    });

    res.json({ success: true, message: "Registration submitted! Waiting for department approval." });
  } catch (err) {
    console.error("Error registering faculty:", err);
    res.status(500).json({ success: false, message: "Database error" });
  }
};

//=========================================================
// Get Pending Registrations
//=========================================================
const getPendingRegistrations = async (req, res) => {
  const { dept_id } = req.params;
  try {
    const results = await db('global_pending_faculty_registrations').where({ dept_id });
    res.json(results);
  } catch (err) {
    console.error("Error fetching pending registrations:", err);
    res.status(500).json({ error: "Database error" });
  }
};

//=========================================================
// Approve Faculty Registration
//=========================================================
const approveFaculty = async (req, res) => {
  const { id, faculty_id: req_faculty_id } = req.body;
  if (!id && !req_faculty_id) {
    return res.status(400).json({ success: false, message: "Pending ID or Faculty ID required" });
  }

  const trx = await db.transaction();
  try {
    const query = id ? { id } : { faculty_id: req_faculty_id };
    const pendingRows = await trx('global_pending_faculty_registrations').where(query);
    if (pendingRows.length === 0) {
      await trx.rollback();
      return res.status(404).json({ success: false, message: "Registration not found" });
    }

    const { id: pending_id, faculty_id, name, email, dept_id } = pendingRows[0];

    // Authorization: Department users can only approve registrations for their own department
    if (req.session.role === 'department') {
      if (!req.session.dept_id || req.session.dept_id.toUpperCase() !== dept_id.toUpperCase()) {
        await trx.rollback();
        return res.status(403).json({ success: false, message: "Forbidden: Cannot approve faculty for another department" });
      }
    }

    const resolvedPwd = resolveOnboardingPassword(req.body.password, 'DEFAULT_FACULTY_PASSWORD');
    const defaultPassword = await bcrypt.hash(resolvedPwd.password, 10);

    await trx('global_faculty').insert({
      faculty_id, dept_id, name, email, password: defaultPassword, must_change_password: true
    });

    await trx('global_directory')
      .insert({ user_id: email, role: 'faculty', dept_id })
      .onConflict('user_id').ignore();

    await trx('global_pending_faculty_registrations').where({ id: pending_id }).del();

    if (dept_id) {
      await logActivity(req, dept_id, 'CREATE', 'FACULTY', `Approved faculty registration ${name} (${faculty_id})`);
    }

    await trx.commit();
    res.json({
      success: true,
      message: "Faculty approved and added.",
      ...(resolvedPwd.isGenerated ? { generated_password: resolvedPwd.password } : {})
    });
  } catch (err) {
    await trx.rollback();
    console.error("Error approving faculty:", err);
    res.status(500).json({ success: false, message: "Database error" });
  }
};

//=========================================================
// Reject Faculty Registration
//=========================================================
const rejectFaculty = async (req, res) => {
  const { id, faculty_id } = req.body;
  if (!id && !faculty_id) {
    return res.status(400).json({ success: false, message: "Pending ID or Faculty ID required" });
  }

  try {
    const query = id ? { id } : { faculty_id };
    const pending = await db('global_pending_faculty_registrations').where(query).first();
    if (!pending) {
      return res.status(404).json({ success: false, message: "Registration not found" });
    }

    // Authorization: Department users can only reject registrations for their own department
    if (req.session.role === 'department') {
      if (!req.session.dept_id || req.session.dept_id.toUpperCase() !== pending.dept_id.toUpperCase()) {
        return res.status(403).json({ success: false, message: "Forbidden: Cannot reject faculty for another department" });
      }
    }

    await db('global_pending_faculty_registrations').where({ id: pending.id }).del();
    if (pending.dept_id) {
      await logActivity(req, pending.dept_id, 'DELETE', 'FACULTY', `Rejected faculty registration ${pending.name || pending.faculty_id} (${pending.faculty_id})`);
    }
    res.json({ success: true, message: "Registration rejected." });
  } catch (err) {
    console.error("Error rejecting faculty:", err);
    res.status(500).json({ success: false, message: "Database error" });
  }
};

//=========================================================
// Update Faculty Details
//=========================================================
const updateFaculty = async (req, res) => {
  const { faculty_id } = req.params;
  const { name, email, position, dob, joining_date, profile_picture_url } = req.body;
  const dept_id = req.session?.dept_id || req.query.dept_id || req.body?.dept_id;

  try {
    const safeDob = dob || null;
    const safeJoiningDate = joining_date || null;
    const q = db('global_faculty').where({ faculty_id });
    if (dept_id) q.andWhere({ dept_id });

    const updatePayload = { name, email, position, dob: safeDob, joining_date: safeJoiningDate };
    if (profile_picture_url !== undefined) {
      updatePayload.profile_picture_url = profile_picture_url;
    }
    await q.update(updatePayload);

    if (dept_id) {
      await logActivity(req, dept_id, 'UPDATE', 'FACULTY', `Updated faculty details for ${name || faculty_id} (${faculty_id})`);
    }
      
    res.json({ success: true, message: "Faculty updated" });
  } catch (err) {
    res.status(500).json({ success: false, message: "Error updating faculty" });
  }
};

//=========================================================
// Upload Faculty Photo (Admin / Department)
//=========================================================
const uploadFacultyPhotoByAdmin = async (req, res) => {
  const { faculty_id } = req.params;

  if (!req.file || !req.file.buffer) {
    return res.status(400).json({ success: false, message: "No image provided" });
  }

  // Validate genuine image magic bytes (PNG, JPEG, WEBP, GIF)
  const fileType = validateMagicBytes(req.file.buffer);
  if (!fileType) {
    return res.status(400).json({ success: false, message: "Invalid or disguised image file format. Supported formats: PNG, JPEG, WEBP, GIF." });
  }

  try {
    const faculty = await db('global_faculty').where({ faculty_id }).first();
    if (!faculty) {
      return res.status(404).json({ success: false, message: "Faculty member not found" });
    }

    if (req.session?.role === 'department' && req.session.dept_id) {
      if (faculty.dept_id.toUpperCase() !== req.session.dept_id.toUpperCase()) {
        return res.status(403).json({ success: false, message: "Forbidden: Cannot edit faculty from another department" });
      }
    }

    const safeFacId = String(faculty_id).replace(/[^a-zA-Z0-9_-]/g, '');
    const publicId = `faculty_${safeFacId}_${Date.now()}`;

    // Upload directly to Cloudinary
    const uploadResult = await new Promise((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        {
          folder: 'faculty_profiles',
          public_id: publicId,
          transformation: [
            { width: 800, height: 800, crop: "fill", gravity: "face" }
          ],
          tags: [`faculty_${safeFacId}`, 'admin_upload']
        },
        (error, result) => {
          if (error) reject(error);
          else resolve(result);
        }
      );
      uploadStream.end(req.file.buffer);
    });

    const newUrl = uploadResult.secure_url;
    const oldUrl = faculty.profile_picture_url;

    // Update database
    await db('global_faculty')
      .where({ faculty_id })
      .update({ profile_picture_url: newUrl });

    // Clean up old image from Cloudinary if different
    if (oldUrl && oldUrl !== newUrl) {
      const match = oldUrl.match(/faculty_profiles\/([^/?.]+)/);
      if (match && process.env.CLOUDINARY_API_KEY) {
        const oldPublicId = `faculty_profiles/${match[1]}`;
        cloudinary.uploader.destroy(oldPublicId).catch(e => console.warn("Failed to delete old image:", e.message));
      }
    }

    await logActivity(req, faculty.dept_id, 'UPDATE', 'FACULTY', `Updated profile picture for ${faculty.name} (${faculty_id})`);

    res.json({ success: true, url: newUrl, message: "Faculty photo updated successfully" });
  } catch (err) {
    console.error("Error uploading faculty photo by admin/department:", err);
    res.status(500).json({ success: false, message: "Failed to upload photo", details: err.message });
  }
};

//=========================================================
// Remove Faculty Photo (Admin / Department)
//=========================================================
const removeFacultyPhotoByAdmin = async (req, res) => {
  const { faculty_id } = req.params;

  try {
    const faculty = await db('global_faculty').where({ faculty_id }).first();
    if (!faculty) {
      return res.status(404).json({ success: false, message: "Faculty member not found" });
    }

    if (req.session?.role === 'department' && req.session.dept_id) {
      if (faculty.dept_id.toUpperCase() !== req.session.dept_id.toUpperCase()) {
        return res.status(403).json({ success: false, message: "Forbidden: Cannot edit faculty from another department" });
      }
    }

    const oldUrl = faculty.profile_picture_url;
    await db('global_faculty').where({ faculty_id }).update({ profile_picture_url: null });

    if (oldUrl) {
      try {
        const match = oldUrl.match(/faculty_profiles\/([^/?.]+)/);
        if (match && process.env.CLOUDINARY_API_KEY) {
          const oldPublicId = `faculty_profiles/${match[1]}`;
          await cloudinary.uploader.destroy(oldPublicId);
        }
      } catch (cloudErr) {
        console.warn("Cloudinary cleanup notice:", cloudErr.message);
      }
    }

    await logActivity(req, faculty.dept_id, 'UPDATE', 'FACULTY', `Removed profile picture for ${faculty.name} (${faculty_id})`);

    res.json({ success: true, message: "Profile picture removed" });
  } catch (err) {
    console.error("Error removing faculty photo:", err);
    res.status(500).json({ success: false, message: "Failed to remove photo" });
  }
};

//=========================================================
// Delete Faculty
//=========================================================
const deleteFaculty = async (req, res) => {
  const { faculty_id } = req.params;
  const dept_id = req.session?.dept_id || req.query?.dept_id || req.body?.dept_id;

  if (!faculty_id || typeof faculty_id !== 'string') {
    return res.status(400).json({ success: false, message: "Valid faculty_id is required" });
  }

  const cleanFacultyId = faculty_id.trim();
  const upperFacId = cleanFacultyId.toUpperCase();
  const cleanDeptId = dept_id ? String(dept_id).trim().toUpperCase() : null;

  const trx = await db.transaction();
  try {
    const q = trx('global_faculty')
      .whereRaw('UPPER(TRIM(faculty_id)) = ?', [upperFacId])
      .forUpdate();

    if (cleanDeptId) {
      q.andWhereRaw('UPPER(TRIM(dept_id)) = ?', [cleanDeptId]);
    }

    const faculty = await q.first();
    if (!faculty) {
      await trx.rollback();
      return res.status(404).json({ success: false, message: "Faculty not found" });
    }

    const actualDeptId = faculty.dept_id;
    const upperDeptId = String(actualDeptId).trim().toUpperCase();

    // Tenant Isolation: Department accounts cannot delete faculty from another department
    if (req.session?.role === 'department' && req.session.dept_id) {
      if (req.session.dept_id.toUpperCase() !== upperDeptId) {
        await trx.rollback();
        return res.status(403).json({ success: false, message: "Forbidden: Cannot delete faculty from another department" });
      }
    }

    const profilePicUrl = faculty.profile_picture_url;
    const facultyEmail = faculty.email;

    // 1. Directory login credentials
    if (facultyEmail) {
      await trx('global_directory')
        .where({ role: 'faculty' })
        .whereRaw('UPPER(TRIM(user_id)) = ?', [facultyEmail.trim().toUpperCase()])
        .del();
    }

    // 2. Course assignments
    await trx('global_assign')
      .whereRaw('UPPER(TRIM(faculty_id)) = ? AND UPPER(TRIM(dept_id)) = ?', [upperFacId, upperDeptId])
      .del();

    // 3. Raw student ratings & feedback
    await trx('global_student_feedback')
      .whereRaw('UPPER(TRIM(faculty_id)) = ? AND UPPER(TRIM(dept_id)) = ?', [upperFacId, upperDeptId])
      .del();

    // 4. Aggregated faculty scorecards (analytics & ratings)
    await trx('global_faculty_scorecards')
      .whereRaw('UPPER(TRIM(faculty_id)) = ? AND UPPER(TRIM(dept_id)) = ?', [upperFacId, upperDeptId])
      .del()
      .catch(() => {});

    // 5. Faculty-specific student remarks
    await trx('global_faculty_remarks')
      .whereRaw('UPPER(TRIM(faculty_id)) = ? AND UPPER(TRIM(dept_id)) = ?', [upperFacId, upperDeptId])
      .del()
      .catch(() => {});

    // 6. Section remarks and vector embeddings
    await trx('global_section_remarks')
      .whereRaw('UPPER(TRIM(faculty_id)) = ? AND UPPER(TRIM(dept_id)) = ?', [upperFacId, upperDeptId])
      .del()
      .catch(() => {});

    // 7. Department HOD notes to faculty
    await trx('global_faculty_notes')
      .whereRaw('UPPER(TRIM(faculty_id)) = ? AND UPPER(TRIM(dept_id)) = ?', [upperFacId, upperDeptId])
      .del();

    // 8. Pending faculty registrations
    await trx('global_pending_faculty_registrations')
      .whereRaw('UPPER(TRIM(faculty_id)) = ? AND UPPER(TRIM(dept_id)) = ?', [upperFacId, upperDeptId])
      .del()
      .catch(() => {});

    // 9. Primary faculty record
    await trx('global_faculty')
      .whereRaw('UPPER(TRIM(faculty_id)) = ? AND UPPER(TRIM(dept_id)) = ?', [upperFacId, upperDeptId])
      .del();

    await logActivity(req, actualDeptId, 'DELETE', 'FACULTY', `Deleted faculty member ${faculty.name || upperFacId} (${upperFacId})`);

    await trx.commit();

    // Asynchronous Cloudinary asset cleanup (outside transaction so network latency doesn't block DB locks)
    if (profilePicUrl) {
      try {
        const match = profilePicUrl.match(/faculty_profiles\/([^/?.]+)/);
        if (match && process.env.CLOUDINARY_API_KEY) {
          const publicId = `faculty_profiles/${match[1]}`;
          await cloudinary.uploader.destroy(publicId);
        }
      } catch (cloudErr) {
        console.warn("[Media Cleanup Notice] Cloudinary photo deletion warning:", cloudErr.message);
      }
    }

    res.json({ success: true, message: "Faculty deleted permanently" });
  } catch (err) {
    await trx.rollback();
    console.error("Error deleting faculty:", err);
    res.status(500).json({ success: false, message: "Error deleting faculty" });
  }
};

//=========================================================
// Bulk Faculty Upload
//=========================================================
const bulkUploadFaculty = async (req, res) => {
  const { dept_id, faculty } = req.body;
  if (!dept_id || !faculty || !Array.isArray(faculty) || faculty.length === 0) {
    return res.status(400).json({ error: "Invalid payload" });
  }

  const cleanDeptId = String(dept_id).trim().toUpperCase();
  if (req.session?.role === 'department' && req.session.dept_id && req.session.dept_id.toUpperCase() !== cleanDeptId) {
    return res.status(403).json({ error: "Unauthorized: Cannot bulk upload faculty for another department." });
  }

  if (faculty.length > 1000) {
    return res.status(400).json({ error: "Batch size exceeds maximum limit of 1000 records per upload." });
  }

  const trx = await db.transaction();
  try {
    let insertedCount = 0;
    let newlyCreatedCount = 0;
    // Hash onboarding temporary password once before loop to avoid blocking the Node.js event loop
    const resolvedPwd = resolveOnboardingPassword(null, 'DEFAULT_FACULTY_PASSWORD');
    const defaultPassword = await bcrypt.hash(resolvedPwd.password, 10);
    
    for (const f of faculty) {
      if (!f.faculty_id || !f.name) continue;
      const cleanFacultyId = String(f.faculty_id).trim().toUpperCase();
      const cleanName = String(f.name).trim();
      let cleanEmail = (f.email && String(f.email).trim()) 
        ? String(f.email).trim().toLowerCase() 
        : `${cleanFacultyId.toLowerCase()}@mit.gmail.com`;
      
      // Check if email is already taken by another faculty member to avoid ER_DUP_ENTRY
      const emailConflict = await trx('global_faculty')
        .where({ email: cleanEmail })
        .whereNot({ faculty_id: cleanFacultyId })
        .first();

      if (emailConflict) {
        // Disambiguate email to guarantee uniqueness
        cleanEmail = `${cleanFacultyId.toLowerCase()}.${cleanDeptId.toLowerCase()}@mit.gmail.com`;
        const secondConflict = await trx('global_faculty')
          .where({ email: cleanEmail })
          .whereNot({ faculty_id: cleanFacultyId })
          .first();
        if (secondConflict) {
          cleanEmail = `${cleanFacultyId.toLowerCase()}.${cleanDeptId.toLowerCase()}.${Date.now().toString().slice(-4)}@mit.gmail.com`;
        }
      }

      // Upsert global_faculty
      const existing = await trx('global_faculty')
        .where({ faculty_id: cleanFacultyId, dept_id: cleanDeptId })
        .first();

      if (!existing) {
        await trx('global_faculty').insert({
          faculty_id: cleanFacultyId,
          dept_id: cleanDeptId,
          name: cleanName,
          email: cleanEmail,
          password: defaultPassword,
          must_change_password: true,
          is_active: 1
        });
        insertedCount++;
        newlyCreatedCount++;
      } else {
        // Update existing faculty name & reactivate if needed
        await trx('global_faculty')
          .where({ faculty_id: cleanFacultyId, dept_id: cleanDeptId })
          .update({
            name: cleanName,
            is_active: 1
          });
        insertedCount++;
      }
      
      // Upsert global_directory with both email and faculty_id
      const safeDeptId = cleanDeptId.substring(0, 20);
      await trx('global_directory')
        .insert({ user_id: cleanEmail, role: 'faculty', dept_id: safeDeptId })
        .onConflict('user_id')
        .merge({ dept_id: safeDeptId, role: 'faculty' });

      await trx('global_directory')
        .insert({ user_id: cleanFacultyId, role: 'faculty', dept_id: safeDeptId })
        .onConflict('user_id')
        .merge({ dept_id: safeDeptId, role: 'faculty' });
    }

    await logActivity(req, cleanDeptId, 'UPLOAD', 'FACULTY', `Bulk uploaded ${insertedCount} faculty members`);

    await trx.commit();
    res.json({
      message: "Bulk upload successful",
      inserted: insertedCount,
      ...(newlyCreatedCount > 0 && resolvedPwd.isGenerated ? { generated_password: resolvedPwd.password } : {})
    });
  } catch (err) {
    await trx.rollback();
    console.error("Bulk Faculty Upload Error:", err);
    res.status(500).json({ error: "Failed to upload faculty", details: err.message });
  }
};

//=========================================================
// Update Own Profile (Faculty)
//=========================================================
const updateOwnProfile = async (req, res) => {
  const faculty_id = req.session.faculty_id;
  const dept_id = req.session.dept_id;
  const { email, password, joining_date, dob } = req.body;
  
  if (!faculty_id) return res.status(401).json({ success: false, message: "Unauthorized" });

  if (password !== undefined && password !== null && password.trim() !== '') {
    if (password.length < 6) {
      return res.status(400).json({ success: false, message: "Password must be at least 6 characters long." });
    }
  }

  const trx = await db.transaction();
  try {
    const currentFaculty = await trx('global_faculty').where({ faculty_id, dept_id }).first();
    if (!currentFaculty) {
      await trx.rollback();
      return res.status(404).json({ success: false, message: "Faculty not found" });
    }

    const updateData = {};
    if (joining_date !== undefined) updateData.joining_date = joining_date || null;
    if (dob !== undefined) updateData.dob = dob || null;
    
    let emailChanged = false;
    let oldEmail = currentFaculty.email;
    
    if (email && email !== oldEmail) {
      const existing = await trx('global_faculty').where({ email }).first();
      if (existing) {
        await trx.rollback();
        return res.json({ success: false, message: "Email is already in use." });
      }
      updateData.email = email;
      emailChanged = true;
    }
    
    if (password && password.trim() !== '') {
      if (password.length < 6) {
        await trx.rollback();
        return res.status(400).json({ success: false, message: "Password must be at least 6 characters long." });
      }
      updateData.password = await bcrypt.hash(password, 10);
      updateData.must_change_password = false;
      if (req.session) {
        req.session.must_change_password = false;
      }
    }
    
    if (Object.keys(updateData).length > 0) {
      await trx('global_faculty').where({ faculty_id, dept_id }).update(updateData);
      
      if (emailChanged) {
        await trx('global_directory').where({ user_id: oldEmail, role: 'faculty' }).update({ user_id: email });
      }
    }
    
    await trx.commit();
    res.json({ success: true, message: "Profile updated successfully" });
  } catch (err) {
    await trx.rollback();
    console.error("Error updating own profile:", err);
    res.status(500).json({ success: false, message: "Database error" });
  }
};

//=========================================================
// Upload Temporary Profile Picture (Returns URLs, no DB save)
//=========================================================
const uploadTempProfilePicture = async (req, res) => {
  try {
    if (!req.file || !req.file.buffer) {
      return res.status(400).json({ success: false, message: "No image provided" });
    }

    // Validate genuine image magic bytes (PNG, JPEG, WEBP, GIF)
    const fileType = validateMagicBytes(req.file.buffer);
    if (!fileType) {
      return res.status(400).json({ success: false, message: "Invalid or disguised image file format. Supported formats: PNG, JPEG, WEBP, GIF." });
    }

    // Scope temporary upload to the authenticated faculty member to prevent asset confusion / IDOR
    const facultyId = req.session?.faculty_id ? String(req.session.faculty_id).replace(/[^a-zA-Z0-9_-]/g, '') : 'fac';
    const tempPublicId = `temp_${facultyId}_${Date.now()}`;

    const uploadResult = await new Promise((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        { 
          folder: 'faculty_profiles', 
          public_id: tempPublicId,
          tags: ['temp_upload', `faculty_${facultyId}`] 
        },
        (error, result) => {
          if (error) reject(error);
          else resolve(result);
        }
      );
      uploadStream.end(req.file.buffer);
    });

    const rawUrl = uploadResult.secure_url;
    
    // User's defined comprehensive prompt
    const rawAiPrompt = `Create a highly professional LinkedIn profile photograph of the person in the reference image. Preserve the person's exact facial identity, facial structure, natural skin tone, eyes, nose, jawline, hairstyle, and overall appearance. Do not change or beautify the face excessively. The person must remain clearly recognizable as the same individual. Professional appearance: Corporate, confident, approachable, and intelligent expression Natural subtle smile or calm confident expression Upright posture Head and shoulders / upper-chest framing Direct eye contact with the camera Professional modern business attire: well-fitted dark navy or charcoal blazer with a clean white or light-blue shirt No tie unless it naturally suits the appearance Neat, professional hairstyle Clean and natural grooming Photography: Premium corporate headshot photography Soft, natural studio lighting Realistic facial shadows Sharp focus on the eyes and face Natural skin texture and realistic detail Subtle background depth and blur Clean neutral light-gray or soft off-white background Balanced exposure and natural skin tones Professional DSLR/mirrorless camera appearance 85mm portrait-lens aesthetic Photorealistic and natural, not AI-looking Preserve fine facial details without unnecessary ultra-high-resolution detail Composition: Centered face Face occupying approximately 55–65% of the frame Square 1:1 composition Optimized specifically for a LinkedIn profile picture Enough space around the head and shoulders for circular/profile cropping Clean, minimal corporate composition Output optimization: Maintain maximum practical visual quality while avoiding unnecessarily high resolution Target approximately 800×800 pixels Use JPEG/JPG format Use high-quality JPEG compression around 85–90% Target a final file size of less than 1 MB Do not sacrifice facial clarity, sharpness, skin texture, or identity to reduce file size Prioritize efficient JPEG compression rather than reducing image quality excessively Avoid: cartoon/anime appearance, excessive skin smoothing, plastic skin, facial reshaping, unrealistic eyes, altered facial identity, exaggerated smile, dramatic cinematic lighting, excessive contrast, flashy clothing, distracting backgrounds, text, logos, watermarks, sunglasses, heavy makeup, artificial beauty filters, excessive sharpening, compression artifacts, pixelation, blurry facial details. The final result should look like a premium professional corporate headshot, while being technically optimized as a high-quality, lightweight LinkedIn profile image under 1 MB.`;
    
    // Remove all commas and special punctuation to prevent Cloudinary URL parser from breaking
    const safeAiPrompt = rawAiPrompt.replace(/[^a-zA-Z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    
    const aiUrl = cloudinary.url(uploadResult.public_id, {
      secure: true,
      transformation: [
        { width: 800, height: 800, crop: "fill", gravity: "face" },
        { effect: "gen_restore" },
        { effect: `gen_background_replace:prompt_${safeAiPrompt}` }
      ]
    });

    res.json({ success: true, rawUrl, aiUrl, public_id: uploadResult.public_id });
  } catch (err) {
    console.error("Error uploading temporary picture:", err);
    res.status(500).json({ success: false, message: "Failed to upload image", details: err.message });
  }
};

//=========================================================
// Save Final Profile Picture to Database
//=========================================================
const saveProfilePicture = async (req, res) => {
  try {
    const { faculty_id, dept_id } = req.session;
    const { finalUrl } = req.body;

    if (!finalUrl || typeof finalUrl !== 'string') {
      return res.status(400).json({ success: false, message: "No URL provided" });
    }

    const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
    if (!cloudName || !finalUrl.startsWith(`https://res.cloudinary.com/${cloudName}/`)) {
      return res.status(403).json({ success: false, message: "Invalid image source. Untrusted URL detected." });
    }

    // Ensure the image belongs strictly to the faculty_profiles namespace
    if (!finalUrl.includes('/faculty_profiles/')) {
      return res.status(403).json({ success: false, message: "Invalid image namespace." });
    }

    // Fetch old URL before updating
    const currentFaculty = await db('global_faculty').where({ faculty_id, dept_id }).first();
    const oldUrl = currentFaculty?.profile_picture_url;

    await db('global_faculty')
      .where({ faculty_id, dept_id })
      .update({ profile_picture_url: finalUrl });

    // Clean up old image from Cloudinary
    if (oldUrl && oldUrl !== finalUrl) {
      const match = oldUrl.match(/faculty_profiles\/([^/?.]+)/);
      if (match) {
        const oldPublicId = `faculty_profiles/${match[1]}`;
        cloudinary.uploader.destroy(oldPublicId).catch(e => console.error("Failed to delete old image", e));
      }
    }

    // Remove temp tag from the new image to make it permanent
    const newMatch = finalUrl.match(/faculty_profiles\/([^/?.]+)/);
    if (newMatch) {
      const newPublicId = `faculty_profiles/${newMatch[1]}`;
      cloudinary.uploader.remove_tag('temp_upload', [newPublicId]).catch(e => console.error("Failed to remove temp tag", e));
    }

    res.json({ success: true, url: finalUrl });
  } catch (err) {
    console.error("Error saving profile picture:", err);
    res.status(500).json({ success: false, message: "Failed to save image" });
  }
};

//=========================================================
// Delete Temporary Profile Picture
//=========================================================
const deleteTempProfilePicture = async (req, res) => {
  try {
    const { public_id } = req.body;
    const facultyId = req.session?.faculty_id ? String(req.session.faculty_id).replace(/[^a-zA-Z0-9_-]/g, '') : null;

    if (!public_id || typeof public_id !== 'string') {
      return res.status(400).json({ success: false, message: "Missing or invalid public_id" });
    }

    // Strict IDOR prevention: only allow deleting temp images that belong to the active faculty session
    const expectedPrefix = `faculty_profiles/temp_${facultyId}_`;
    if (!facultyId || !public_id.startsWith(expectedPrefix)) {
      return res.status(403).json({ success: false, message: "Unauthorized: You cannot delete assets outside your session." });
    }

    await cloudinary.uploader.destroy(public_id);
    res.json({ success: true });
  } catch (err) {
    console.error("Error deleting temp picture:", err);
    res.status(500).json({ success: false, message: "Failed to delete temporary image" });
  }
};

module.exports = {
  addFaculty,
  registerFaculty,
  getPendingRegistrations,
  approveFaculty,
  rejectFaculty,
  updateFaculty,
  uploadFacultyPhotoByAdmin,
  removeFacultyPhotoByAdmin,
  deleteFaculty,
  bulkUploadFaculty,
  updateOwnProfile,
  uploadTempProfilePicture,
  saveProfilePicture,
  deleteTempProfilePicture
};
