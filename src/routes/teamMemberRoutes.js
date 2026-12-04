const express = require('express');
const router = express.Router();

const {
  createTeamMember,
  getTeamMembers,
  getTeamMemberById,
  getTeamMemberBySlug,
  updateTeamMember,
  deleteTeamMember,
} = require('../controllers/teamMemberController');
const { requireUserToken } = require('../middleware/authMiddleware');

// 1. Create Team Member - POST /api/team-members
router.post('/', requireUserToken, createTeamMember);

// 2. Get all Team Members - GET /api/team-members
// Public: always active only (isActive query cannot expose inactive records)
router.get('/', getTeamMembers);

// 3. Get Team Member by slug - GET /api/team-members/slug/:slug
// Must be registered before /:id to avoid treating "slug" as an ObjectId
router.get('/slug/:slug', getTeamMemberBySlug);

// 4. Get Team Member by id - GET /api/team-members/:id
router.get('/:id', getTeamMemberById);

// 5. Update Team Member - PUT /api/team-members/:id
router.put('/:id', requireUserToken, updateTeamMember);

// 6. Delete Team Member - DELETE /api/team-members/:id (soft delete)
router.delete('/:id', requireUserToken, deleteTeamMember);

module.exports = router;
