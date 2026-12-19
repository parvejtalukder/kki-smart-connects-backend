import { getDB } from "../config/mongodb.js";

export const ALLOWED_TYPES = new Set(["Poem", "Article", "Story", "Essay"]);
const OPEN_STATUSES = ["submitted", "under_review"];
const MAX_TITLE_LENGTH = 150;
const MIN_CONTENT_LENGTH = 50;
const MAX_CONTENT_LENGTH = 20000;
const POSTS_PER_APPLICATION = 1;

export const slugify = (value) => {
  const slug = String(value)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);

  return slug || "author";
};

export const createUniqueSlug = async (collection, base) => {
  let slug = base;
  let suffix = 2;

  while (await collection.findOne({ slug }, { projection: { _id: 1 } })) {
    slug = `${base}-${suffix}`;
    suffix += 1;
  }

  return slug;
};

const normalizePost = (post, type, order) => {
  const title = typeof post?.title === "string" ? post.title.trim() : "";
  const theme = typeof post?.theme === "string" ? post.theme.trim() : "";
  const content = typeof post?.content === "string" ? post.content.trim() : "";

  if (!title || title.length > MAX_TITLE_LENGTH) {
    return {
      error: `Post ${order}: title must be between 1 and ${MAX_TITLE_LENGTH} characters.`,
    };
  }

  if (!theme || theme.length > MAX_TITLE_LENGTH) {
    return {
      error: `Post ${order}: theme must be between 1 and ${MAX_TITLE_LENGTH} characters.`,
    };
  }

  if (content.length < MIN_CONTENT_LENGTH || content.length > MAX_CONTENT_LENGTH) {
    return {
      error: `Post ${order}: content must be between ${MIN_CONTENT_LENGTH} and ${MAX_CONTENT_LENGTH} characters.`,
    };
  }

  const wordCount = content.split(/\s+/).filter(Boolean).length;

  return {
    post: {
      order,
      category: type,
      title,
      theme,
      content,
      wordCount,
    },
  };
};

export const initialSubmit = async (req, res, next) => {
  try {
    const { uid, email } = req.user || {};

    if (!uid || !email) {
      return res.status(401).json({
        success: false,
        message: "Authentication required.",
      });
    }

    const body = req.body || {};
    const type = typeof body.type === "string" ? body.type.trim() : "";
    const rawPosts = Array.isArray(body.posts) ? body.posts : [];

    if (!ALLOWED_TYPES.has(type)) {
      return res.status(400).json({
        success: false,
        message: "Choose a valid submission type.",
      });
    }

    if (rawPosts.length !== POSTS_PER_APPLICATION) {
      return res.status(400).json({
        success: false,
        message: `One ${type.toLowerCase()} is submitted per application.`,
      });
    }

    const posts = [];

    for (let index = 0; index < rawPosts.length; index += 1) {
      const result = normalizePost(rawPosts[index], type, index + 1);

      if (result.error) {
        return res.status(400).json({
          success: false,
          message: result.error,
        });
      }

      posts.push(result.post);
    }

    const db = getDB();
    const users = db.collection("users");
    const authors = db.collection("authors");
    const applications = db.collection("applications");
    const postsCollection = db.collection("posts");

    const user = await users.findOne({ firebaseUid: uid });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found.",
      });
    }

    const openApplication = await applications.findOne(
      { userId: user._id, status: { $in: OPEN_STATUSES } },
      { projection: { _id: 1 } }
    );

    if (openApplication) {
      return res.status(409).json({
        success: false,
        message: "You already have an open submission.",
      });
    }

    const now = new Date();

    let author = await authors.findOne({ userId: user._id });

    if (author?.verified === true) {
      return res.status(409).json({
        success: false,
        message: "This account is already a verified author.",
      });
    }

    if (!author) {
      const publicName = String(user.displayName || "").trim() || email.split("@")[0];
      const slug = await createUniqueSlug(authors, slugify(publicName));

      const newAuthor = {
        userId: user._id,
        firebaseUid: uid,
        publicName,
        slug,
        photoURL: user.photoURL || null,
        verified: false,
        createdAt: now,
        updatedAt: now,
      };

      const authorResult = await authors.insertOne(newAuthor);
      author = { ...newAuthor, _id: authorResult.insertedId };
    }

    const applicationResult = await applications.insertOne({
      userId: user._id,
      authorId: author._id,
      type,
      status: "submitted",
      postIds: [],
      submittedAt: now,
      createdAt: now,
      updatedAt: now,
    });

    const applicationId = applicationResult.insertedId;

    try {
      const postsResult = await postsCollection.insertMany(
        posts.map((post) => ({
          ...post,
          applicationId,
          authorId: author._id,
          userId: user._id,
          status: "draft",
          createdAt: now,
          updatedAt: now,
        }))
      );

      const postIds = Object.values(postsResult.insertedIds);

      await applications.updateOne(
        { _id: applicationId },
        { $set: { postIds, updatedAt: new Date() } }
      );

      return res.status(201).json({
        success: true,
        message: "Application submitted successfully.",
        application: {
          _id: applicationId,
          type,
          status: "submitted",
          submittedAt: now,
          postCount: postIds.length,
        },
        posts: posts.map((post, index) => ({
          _id: postIds[index],
          order: post.order,
          title: post.title,
          status: "draft",
        })),
      });
    } catch (error) {
      await applications.deleteOne({ _id: applicationId });
      await postsCollection.deleteMany({ applicationId });
      throw error;
    }
  } catch (error) {
    next(error);
  }
};
