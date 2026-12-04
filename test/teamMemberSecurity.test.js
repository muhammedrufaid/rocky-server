const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const http = require('http');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-team-member';
process.env.API_SECRET_KEY = process.env.API_SECRET_KEY || 'test-api-secret-key';

const TeamMember = require('../src/models/TeamMember');
const User = require('../src/models/User');
const {
  getTeamMembers,
  getTeamMemberBySlug,
  getTeamMemberById,
  deleteTeamMember,
  updateTeamMember,
} = require('../src/controllers/teamMemberController');
const teamMemberRoutes = require('../src/routes/teamMemberRoutes');
const { requireApiKey } = require('../src/middleware/apiKeyMiddleware');

const ACTIVE_ID = new mongoose.Types.ObjectId().toString();
const INACTIVE_ID = new mongoose.Types.ObjectId().toString();

const seed = [
  {
    _id: ACTIVE_ID,
    order: 1,
    name: 'Active Member',
    slug: 'active-member',
    department: 'Sales',
    designation: 'Agent',
    isActive: true,
    isAdmin: false,
    isAgent: true,
  },
  {
    _id: INACTIVE_ID,
    order: 2,
    name: 'Inactive Member',
    slug: 'inactive-member',
    department: 'Property Management',
    designation: 'Manager',
    isActive: false,
    isAdmin: true,
    isAgent: false,
  },
];

function matchesFilter(doc, filter) {
  return Object.entries(filter).every(([key, value]) => {
    if (key === '_id') {
      return String(doc._id) === String(value);
    }
    return doc[key] === value;
  });
}

function installTeamMemberMock() {
  const originals = {
    find: TeamMember.find,
    findOne: TeamMember.findOne,
    findByIdAndUpdate: TeamMember.findByIdAndUpdate,
    create: TeamMember.create,
  };

  const store = seed.map((doc) => ({ ...doc }));

  TeamMember.find = (filter = {}) => ({
    sort: async () => store.filter((doc) => matchesFilter(doc, filter)),
  });

  TeamMember.findOne = async (filter = {}) => {
    const found = store.find((doc) => matchesFilter(doc, filter));
    return found ? { ...found } : null;
  };

  TeamMember.findByIdAndUpdate = async (id, updates, options = {}) => {
    const idx = store.findIndex((doc) => String(doc._id) === String(id));
    if (idx < 0) return null;
    store[idx] = { ...store[idx], ...updates };
    return options.new === false ? null : { ...store[idx] };
  };

  TeamMember.create = async (data) => {
    const created = { _id: new mongoose.Types.ObjectId().toString(), ...data };
    store.push(created);
    return created;
  };

  return {
    store,
    restore() {
      TeamMember.find = originals.find;
      TeamMember.findOne = originals.findOne;
      TeamMember.findByIdAndUpdate = originals.findByIdAndUpdate;
      TeamMember.create = originals.create;
    },
  };
}

function installUserMock(usersById) {
  const original = User.findById;
  User.findById = (id) => ({
    select: async () => usersById[String(id)] || null,
  });
  return {
    restore() {
      User.findById = original;
    },
  };
}

function mockRes() {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

function createToken(userId) {
  return jwt.sign({ id: userId }, process.env.JWT_SECRET, { expiresIn: '1h' });
}

function listen(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise((r, j) => server.close((err) => (err ? j(err) : r()))),
      });
    });
  });
}

async function request(baseUrl, method, path, { headers = {}, body } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'x-api-key': process.env.API_SECRET_KEY,
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

test('public list returns active employees only', async () => {
  const mock = installTeamMemberMock();
  try {
    const res = mockRes();
    await getTeamMembers({ query: { isActive: 'false' } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.count, 1);
    assert.equal(res.body.data[0].slug, 'active-member');
    assert.equal(res.body.data.every((m) => m.isActive === true), true);
  } finally {
    mock.restore();
  }
});

test('public inactive slug and id return HTTP 404', async () => {
  const mock = installTeamMemberMock();
  try {
    const slugRes = mockRes();
    await getTeamMemberBySlug(
      { params: { slug: 'inactive-member' }, query: {} },
      slugRes
    );
    assert.equal(slugRes.statusCode, 404);

    const idRes = mockRes();
    await getTeamMemberById(
      { params: { id: INACTIVE_ID }, query: { isActive: 'false' } },
      idRes
    );
    assert.equal(idRes.statusCode, 404);
  } finally {
    mock.restore();
  }
});

test('query params cannot expose inactive records', async () => {
  const mock = installTeamMemberMock();
  try {
    const res = mockRes();
    await getTeamMembers(
      {
        query: {
          isAdmin: 'true',
          isActive: 'false',
          department: 'Property Management',
        },
      },
      res
    );
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.count, 0);

    const agentRes = mockRes();
    await getTeamMembers({ query: { isAgent: 'true' } }, agentRes);
    assert.equal(agentRes.body.count, 1);
    assert.equal(agentRes.body.data[0].slug, 'active-member');
  } finally {
    mock.restore();
  }
});

test('soft delete sets isActive false and reactivation works', async () => {
  const mock = installTeamMemberMock();
  try {
    const res = mockRes();
    await deleteTeamMember({ params: { id: ACTIVE_ID } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.data.isActive, false);

    const stillThere = mock.store.find((d) => String(d._id) === ACTIVE_ID);
    assert.ok(stillThere);
    assert.equal(stillThere.isActive, false);

    const reactivateRes = mockRes();
    await updateTeamMember(
      { params: { id: ACTIVE_ID }, body: { isActive: true } },
      reactivateRes
    );
    assert.equal(reactivateRes.statusCode, 200);
    assert.equal(reactivateRes.body.data.isActive, true);
  } finally {
    mock.restore();
  }
});

test('route security: mutations require JWT; public GETs stay active-only', async () => {
  const teamMock = installTeamMemberMock();
  const userId = new mongoose.Types.ObjectId().toString();
  const userMock = installUserMock({
    [userId]: {
      _id: userId,
      name: 'Admin',
      email: 'admin@example.com',
      role: 'superadmin',
    },
  });

  const app = express();
  app.use(express.json());
  app.use('/api', requireApiKey);
  app.use('/api/team-members', teamMemberRoutes);

  const { baseUrl, close } = await listen(app);

  try {
    const noAuthDelete = await request(
      baseUrl,
      'DELETE',
      `/api/team-members/${ACTIVE_ID}`
    );
    assert.equal(noAuthDelete.status, 401);

    const noAuthCreate = await request(baseUrl, 'POST', '/api/team-members', {
      body: {
        order: 99,
        name: 'New Person',
        department: 'Sales',
        designation: 'Agent',
      },
    });
    assert.equal(noAuthCreate.status, 401);

    const publicActiveList = await request(baseUrl, 'GET', '/api/team-members');
    assert.equal(publicActiveList.status, 200);
    assert.equal(publicActiveList.json.count, 1);
    assert.equal(publicActiveList.json.data[0].slug, 'active-member');

    const publicInactiveQuery = await request(
      baseUrl,
      'GET',
      '/api/team-members?isActive=false'
    );
    assert.equal(publicInactiveQuery.status, 200);
    assert.equal(publicInactiveQuery.json.count, 1);
    assert.equal(publicInactiveQuery.json.data[0].isActive, true);

    const publicInactiveSlug = await request(
      baseUrl,
      'GET',
      '/api/team-members/slug/inactive-member'
    );
    assert.equal(publicInactiveSlug.status, 404);

    const publicInactiveSlugBypass = await request(
      baseUrl,
      'GET',
      '/api/team-members/slug/inactive-member?isActive=false'
    );
    assert.equal(publicInactiveSlugBypass.status, 404);

    const token = createToken(userId);
    const authDeactivate = await request(
      baseUrl,
      'DELETE',
      `/api/team-members/${ACTIVE_ID}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    assert.equal(authDeactivate.status, 200);
    assert.equal(authDeactivate.json.data.isActive, false);

    const authReactivate = await request(
      baseUrl,
      'PUT',
      `/api/team-members/${ACTIVE_ID}`,
      {
        headers: { Authorization: `Bearer ${token}` },
        body: { isActive: true },
      }
    );
    assert.equal(authReactivate.status, 200);
    assert.equal(authReactivate.json.data.isActive, true);

    assert.ok(teamMock.store.find((d) => String(d._id) === ACTIVE_ID));
  } finally {
    await close();
    teamMock.restore();
    userMock.restore();
  }
});
