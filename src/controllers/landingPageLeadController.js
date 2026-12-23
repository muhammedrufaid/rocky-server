const mongoose = require('mongoose');
const LandingPageLead = require('../models/LandingPageLead');
const { sendLandingPageLeadToGoogleSheet } = require('../services/googleSheetsService');
const { sendToZapier, sendGoogleAdsLeadToZapier, ZAPIER_SOURCES } = require('../services/zapierService');

const QUIZ_FIELDS = [
  'goal',
  'propertyType',
  'bedrooms',
  'budget',
  'timeline',
  'purchasedBefore',
  'contactMethod',
  'contactTime',
];

const QUIZ_LABELS = {
  goal: 'Goal',
  propertyType: 'Property type',
  bedrooms: 'Bedrooms',
  budget: 'Budget',
  timeline: 'Timeline',
  purchasedBefore: 'Purchased before',
  contactMethod: 'Contact method',
  contactTime: 'Contact time',
};

function quizForIntegrations(quiz) {
  const source = quiz && typeof quiz.toObject === 'function' ? quiz.toObject() : quiz || {};
  const fields = {};
  for (const field of QUIZ_FIELDS) {
    const value = source[field];
    fields[field] = value == null ? '' : String(value).trim();
  }
  return fields;
}

function quizText(fields) {
  return QUIZ_FIELDS
    .filter((field) => fields[field])
    .map((field) => `${QUIZ_LABELS[field]}: ${fields[field]}`)
    .join('\n');
}

const LANDING_PAGE_FROM_QUERY = {
  'dubai-islands': 'dubai islands',
  'dubai-south': 'dubai south',
  'invest-in-uae': 'invest in uae',
  'aa-tower': 'aa tower',
  'mauritius': 'mauritius',
};

function landingPageFromQuery(query) {
  if (!query || typeof query !== 'object') return null;
  for (const key of Object.keys(query)) {
    const page = LANDING_PAGE_FROM_QUERY[String(key).trim().toLowerCase()];
    if (page) return page;
  }
  return null;
}

const BUDGET_MAX_LENGTH = 100;

function isCalendarDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Returns an error message, or null. Both fields are optional. */
function validateOptionalFields({ budget, preferredDate }) {
  if (budget != null && typeof budget !== 'string') return 'budget must be a string';
  if (budget && budget.trim().length > BUDGET_MAX_LENGTH) {
    return `budget must be ${BUDGET_MAX_LENGTH} characters or fewer`;
  }

  if (preferredDate == null || preferredDate === '') return null;
  if (typeof preferredDate !== 'string' || !isCalendarDate(preferredDate.trim())) {
    return 'preferredDate must be a valid date in YYYY-MM-DD format';
  }
  return null;
}

// 1. Create landing page lead - POST /api/landing-page-lead
const createLandingPageLead = async (req, res) => {
  try {
    const queryLandingPage = landingPageFromQuery(req.query);
    const { subSource, fullName, email, phone, message, language, quiz, budget, preferredDate } = req.body;
    const landingPage = queryLandingPage || req.body.landingPage;

    if (!landingPage || !subSource || !fullName || !email || !phone || !message) {
      return res.status(400).json({
        success: false,
        message: 'Please provide landingPage, subSource, fullName, email, phone and message',
      });
    }

    if (quiz != null && (typeof quiz !== 'object' || Array.isArray(quiz))) {
      return res.status(400).json({
        success: false,
        message: 'quiz must be an object',
      });
    }

    const fieldError = validateOptionalFields({ budget, preferredDate });
    if (fieldError) {
      return res.status(400).json({
        success: false,
        message: fieldError,
      });
    }

    const lead = await LandingPageLead.create({
      landingPage,
      subSource,
      fullName,
      email,
      phone,
      message,
      language,
      ...(budget ? { budget } : {}),
      ...(preferredDate ? { preferredDate: preferredDate.trim() } : {}),
      ...(quiz ? { quiz } : {}),
    });

    const quizAnswers = quizForIntegrations(lead.quiz);

    // Spread after quizAnswers: a top-level budget fills the existing `budget` key,
    // which would otherwise be overwritten by the (empty) quiz budget.
    const optionalFields = {
      ...(lead.budget ? { budget: lead.budget } : {}),
      ...(lead.preferredDate ? { preferredDate: lead.preferredDate } : {}),
    };

    try {
      await sendLandingPageLeadToGoogleSheet({
        landingPage: lead.landingPage,
        subSource: lead.subSource,
        fullName: lead.fullName,
        email: lead.email,
        phone: lead.phone,
        message: lead.message,
        language: lead.language,
        ...quizAnswers,
        ...optionalFields,
      });
    } catch (sheetsError) {
      console.error('[Google Sheets] Unexpected error after landing page lead save:', sheetsError.message);
    }

    const zapierPayload = {
      landingPage: lead.landingPage,
      subSource: lead.subSource,
      fullName: lead.fullName,
      email: lead.email,
      phone: lead.phone,
      message: lead.message,
      language: lead.language,
      quiz: quizText(quizAnswers),
      ...quizAnswers,
      ...optionalFields,
      quizGoal: quizAnswers.goal,
      quizPropertyType: quizAnswers.propertyType,
      quizBedrooms: quizAnswers.bedrooms,
      quizBudget: quizAnswers.budget,
      quizTimeline: quizAnswers.timeline,
      quizPurchasedBefore: quizAnswers.purchasedBefore,
      quizContactMethod: quizAnswers.contactMethod,
      quizContactTime: quizAnswers.contactTime,
      source: ZAPIER_SOURCES.LANDING_PAGE_LEAD,
    };

    // MongoDB is source of truth; Zapier is best-effort (never fails the request)
    try {
      await sendToZapier(zapierPayload);
      await sendGoogleAdsLeadToZapier(zapierPayload);
    } catch (zapierError) {
      console.error('[Zapier] Unexpected error after landing page lead save:', zapierError.message);
    }

    return res.status(201).json({
      success: true,
      message: 'Landing page lead created successfully',
      data: lead,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error',
    });
  }
};

// 2. Get all landing page leads - GET /api/landing-page-lead
const getAllLandingPageLeads = async (req, res) => {
  try {
    const filter = {};
    if (req.query.landingPage) {
      filter.landingPage = String(req.query.landingPage).trim().toLowerCase();
    }

    const leads = await LandingPageLead.find(filter).sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      count: leads.length,
      data: leads,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error',
    });
  }
};

// 3. Get landing page lead by id - GET /api/landing-page-lead/:id
const getLandingPageLeadById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid landing page lead id',
      });
    }

    const lead = await LandingPageLead.findById(id);
    if (!lead) {
      return res.status(404).json({
        success: false,
        message: 'Landing page lead not found',
      });
    }

    return res.status(200).json({
      success: true,
      data: lead,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error',
    });
  }
};

// 4. Update landing page lead - PUT /api/landing-page-lead/:id
const updateLandingPageLead = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid landing page lead id',
      });
    }

    if (req.body.quiz != null && (typeof req.body.quiz !== 'object' || Array.isArray(req.body.quiz))) {
      return res.status(400).json({
        success: false,
        message: 'quiz must be an object',
      });
    }

    const fieldError = validateOptionalFields(req.body);
    if (fieldError) {
      return res.status(400).json({
        success: false,
        message: fieldError,
      });
    }

    const updates = {};
    const allowedFields = ['landingPage', 'subSource', 'fullName', 'email', 'phone', 'message', 'language', 'budget', 'preferredDate', 'quiz'];
    allowedFields.forEach((field) => {
      if (req.body[field] !== undefined) updates[field] = req.body[field];
    });

    const updated = await LandingPageLead.findByIdAndUpdate(id, updates, {
      new: true,
      runValidators: true,
    });

    if (!updated) {
      return res.status(404).json({
        success: false,
        message: 'Landing page lead not found',
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Landing page lead updated successfully',
      data: updated,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error',
    });
  }
};

// 5. Delete landing page lead - DELETE /api/landing-page-lead/:id
const deleteLandingPageLead = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid landing page lead id',
      });
    }

    const deleted = await LandingPageLead.findByIdAndDelete(id);
    if (!deleted) {
      return res.status(404).json({
        success: false,
        message: 'Landing page lead not found',
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Landing page lead deleted successfully',
      data: deleted,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error',
    });
  }
};

module.exports = {
  createLandingPageLead,
  getAllLandingPageLeads,
  getLandingPageLeadById,
  updateLandingPageLead,
  deleteLandingPageLead,
};