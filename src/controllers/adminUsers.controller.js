import { ObjectId } from "mongodb";

import { disconnectUserSockets } from "../config/socket.js";
import { getDB } from "../config/mongodb.js";

const USER_ROLES = new Set(["reader", "author", "admin"]);
const USER_STATUSES = new Set(["active", "blocked"]);
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;
const MAX_SEARCH_LENGTH = 100;
const USER_PROJECTION = {
  _id: 1,
  displayName: 1,
  email: 1,
  photoURL: 1,
  role: 1,
  status: 1,
  createdAt: 1,
  updatedAt: 1,
};
const AUTHOR_PROJECTION = {
  _id: 1,
  publicName: 1,
  slug: 1,
  photoURL: 1,
  verified: 1,
  verifiedAt: 1,
  createdAt: 1,
  updatedAt: 1,
};

const collections = () => {
  const db = getDB();

  return {
    users: db.collection("users"),
    authors: db.collection("authors"),
  };
};

const isValidId = (value) => ObjectId.isValid(value);

const normalizeRole = (user) => user?.role || "reader";
const normalizeStatus = (user) => user?.status || "active";

const escapeRegex = (value) =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const buildSearchPattern = (value) => {
  const search = typeof value === "string" ? value.trim() : "";

  if (!search) {
    return { pattern: null };
  }

  if (search.length > MAX_SEARCH_LENGTH) {
    return {
      pattern: null,
      error: `Search text must be ${MAX_SEARCH_LENGTH} characters or fewer.`,
    };
  }

  return { pattern: new RegExp(escapeRegex(search), "i") };
};

const parsePagination = (query) => {
  const page = Number.parseInt(query.page, 10);
  const limit = Number.parseInt(query.limit, 10);

  const safePage = Number.isInteger(page) && page > 0 ? page : 1;
  const safeLimit =
    Number.isInteger(limit) && limit > 0
      ? Math.min(limit, MAX_PAGE_SIZE)
      : DEFAULT_PAGE_SIZE;

  return {
    page: safePage,
    limit: safeLimit,
    skip: (safePage - 1) * safeLimit,
  };
};

const buildPagination = (page, limit, total) => ({
  page,
  limit,
  total,
  totalPages: Math.ceil(total / limit),
});

const sanitizeAuthorProfile = (author) => {
  if (!author?._id) return null;

  return {
    _id: author._id,
    publicName: author.publicName || "",
    slug: author.slug || "",
    photoURL: author.photoURL || null,
    verified: author.verified === true,
    verifiedAt: author.verifiedAt ?? null,
    createdAt: author.createdAt ?? null,
    updatedAt: author.updatedAt ?? null,
  };
};

const sanitizeUser = (user, author = null) => ({
  _id: user._id,
  displayName: user.displayName || "",
  email: user.email || "",
  photoURL: user.photoURL || null,
  role: normalizeRole(user),
  status: normalizeStatus(user),
  createdAt: user.createdAt ?? null,
  updatedAt: user.updatedAt ?? null,
  authorProfile: sanitizeAuthorProfile(author),
});

const activeAdminFilter = (excludeId) => ({
  role: "admin",
  ...(excludeId ? { _id: { $ne: excludeId } } : {}),
  $or: [{ status: "active" }, { status: { $exists: false } }, { status: null }],
});

const countOtherActiveAdmins = (excludeId) =>
  collections().users.countDocuments(activeAdminFilter(excludeId));

export const getUsers = async (req, res, next) => {
  try {
    const { role, status } = req.query;

    if (role !== undefined && role !== "" && !USER_ROLES.has(role)) {
      return res.status(400).json({
        success: false,
        message: "Choose a valid role.",
      });
    }

    if (status !== undefined && status !== "" && !USER_STATUSES.has(status)) {
      return res.status(400).json({
        success: false,
        message: "Choose a valid account status.",
      });
    }

    const { pattern, error } = buildSearchPattern(req.query.q);

    if (error) {
      return res.status(400).json({ success: false, message: error });
    }

    const { page, limit, skip } = parsePagination(req.query);
    const pipeline = [
      {
        $addFields: {
          normalizedRole: { $ifNull: ["$role", "reader"] },
          normalizedStatus: { $ifNull: ["$status", "active"] },
        },
      },
    ];

    const match = {};

    if (role) match.normalizedRole = role;
    if (status) match.normalizedStatus = status;

    if (Object.keys(match).length) {
      pipeline.push({ $match: match });
    }

    if (pattern) {
      pipeline.push({
        $match: {
          $or: [{ displayName: pattern }, { email: pattern }],
        },
      });
    }

    pipeline.push(
      { $sort: { createdAt: -1, _id: -1 } },
      {
        $lookup: {
          from: "authors",
          localField: "_id",
          foreignField: "userId",
          as: "authorProfile",
        },
      },
      { $unwind: { path: "$authorProfile", preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: 1,
          displayName: 1,
          email: 1,
          photoURL: 1,
          role: "$normalizedRole",
          status: "$normalizedStatus",
          createdAt: 1,
          updatedAt: 1,
          authorProfile: {
            $cond: [
              { $ne: [{ $ifNull: ["$authorProfile._id", null] }, null] },
              {
                _id: "$authorProfile._id",
                publicName: "$authorProfile.publicName",
                slug: "$authorProfile.slug",
                photoURL: "$authorProfile.photoURL",
                verified: { $ifNull: ["$authorProfile.verified", false] },
                verifiedAt: "$authorProfile.verifiedAt",
                createdAt: "$authorProfile.createdAt",
                updatedAt: "$authorProfile.updatedAt",
              },
              null,
            ],
          },
        },
      },
      {
        $facet: {
          items: [{ $skip: skip }, { $limit: limit }],
          total: [{ $count: "count" }],
        },
      }
    );

    const result = await collections().users.aggregate(pipeline).toArray();
    const first = result?.[0];

    return res.status(200).json({
      success: true,
      message: "Users retrieved successfully.",
      users: first?.items ?? [],
      pagination: buildPagination(page, limit, first?.total?.[0]?.count ?? 0),
    });
  } catch (error) {
    return next(error);
  }
};

export const getUser = async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!isValidId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid user ID.",
      });
    }

    const { users, authors } = collections();
    const user = await users.findOne(
      { _id: new ObjectId(id) },
      { projection: USER_PROJECTION }
    );

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found.",
      });
    }

    const author = await authors.findOne(
      { userId: user._id },
      { projection: AUTHOR_PROJECTION }
    );

    return res.status(200).json({
      success: true,
      message: "User retrieved successfully.",
      user: sanitizeUser(user, author),
    });
  } catch (error) {
    return next(error);
  }
};

export const updateUserRole = async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!isValidId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid user ID.",
      });
    }

    const role =
      typeof req.body?.role === "string" ? req.body.role.trim() : "";

    if (!USER_ROLES.has(role)) {
      return res.status(400).json({
        success: false,
        message: "Choose a valid role: reader, author, or admin.",
      });
    }

    const { users, authors } = collections();
    const target = await users.findOne(
      { _id: new ObjectId(id) },
      { projection: USER_PROJECTION }
    );

    if (!target) {
      return res.status(404).json({
        success: false,
        message: "User not found.",
      });
    }

    if (normalizeRole(target) === role) {
      const author = await authors.findOne(
        { userId: target._id },
        { projection: AUTHOR_PROJECTION }
      );

      return res.status(200).json({
        success: true,
        message: `User is already a ${role}.`,
        user: sanitizeUser(target, author),
      });
    }

    if (normalizeRole(target) === "admin" && role !== "admin") {
      const otherActiveAdmins = await countOtherActiveAdmins(target._id);

      if (otherActiveAdmins === 0) {
        return res.status(409).json({
          success: false,
          message: "At least one active admin account must remain.",
        });
      }
    }

    const updated = await users.findOneAndUpdate(
      { _id: target._id },
      { $set: { role, updatedAt: new Date() } },
      { returnDocument: "after", projection: USER_PROJECTION }
    );

    if (!updated) {
      return res.status(404).json({
        success: false,
        message: "User not found.",
      });
    }

    const author = await authors.findOne(
      { userId: updated._id },
      { projection: AUTHOR_PROJECTION }
    );

    return res.status(200).json({
      success: true,
      message: "User role updated successfully.",
      user: sanitizeUser(updated, author),
    });
  } catch (error) {
    return next(error);
  }
};

export const updateUserStatus = async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!isValidId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid user ID.",
      });
    }

    const status =
      typeof req.body?.status === "string" ? req.body.status.trim() : "";

    if (!USER_STATUSES.has(status)) {
      return res.status(400).json({
        success: false,
        message: "Choose a valid account status: active or blocked.",
      });
    }

    const { users, authors } = collections();
    const target = await users.findOne(
      { _id: new ObjectId(id) },
      { projection: USER_PROJECTION }
    );

    if (!target) {
      return res.status(404).json({
        success: false,
        message: "User not found.",
      });
    }

    if (normalizeStatus(target) === status) {
      const author = await authors.findOne(
        { userId: target._id },
        { projection: AUTHOR_PROJECTION }
      );

      return res.status(200).json({
        success: true,
        message:
          status === "blocked"
            ? "User is already blocked."
            : "User is already active.",
        user: sanitizeUser(target, author),
      });
    }

    if (status === "blocked") {
      if (String(target._id) === String(req.adminUser._id)) {
        return res.status(409).json({
          success: false,
          message: "You cannot block your own admin account.",
        });
      }

      if (normalizeRole(target) === "admin") {
        const otherActiveAdmins = await countOtherActiveAdmins(target._id);

        if (otherActiveAdmins === 0) {
          return res.status(409).json({
            success: false,
            message: "At least one active admin account must remain.",
          });
        }
      }
    }

    const updated = await users.findOneAndUpdate(
      { _id: target._id },
      { $set: { status, updatedAt: new Date() } },
      { returnDocument: "after", projection: USER_PROJECTION }
    );

    if (!updated) {
      return res.status(404).json({
        success: false,
        message: "User not found.",
      });
    }

    const author = await authors.findOne(
      { userId: updated._id },
      { projection: AUTHOR_PROJECTION }
    );

    if (status === "blocked") {
      disconnectUserSockets(updated._id);
    }

    return res.status(200).json({
      success: true,
      message:
        status === "blocked"
          ? "User blocked successfully."
          : "User unblocked successfully.",
      user: sanitizeUser(updated, author),
    });
  } catch (error) {
    return next(error);
  }
};
