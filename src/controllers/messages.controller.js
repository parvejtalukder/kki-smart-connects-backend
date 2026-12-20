import { ObjectId } from "mongodb";
import { getDB } from "../config/mongodb.js";
import { translateText } from "../services/message.services.js";
import { io } from "../config/socket.js";

const users = () => getDB().collection("users");
const authors = () => getDB().collection("authors");
const messages = () => getDB().collection("messages");

const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;
const SLUG_PATTERN = /^[a-z0-9-]{1,60}$/;

const buildAuthorFilter = (value) => {
  const identifier = typeof value === "string" ? value.trim() : "";

  if (OBJECT_ID_PATTERN.test(identifier)) {
    return { _id: new ObjectId(identifier) };
  }

  if (SLUG_PATTERN.test(identifier)) {
    return { slug: identifier };
  }

  return null;
};

export const getAuthorChatTarget = async (req, res, next) => {
  try {
    const firebaseUid = req.user?.uid;

    if (!firebaseUid) {
      return res.status(401).json({
        success: false,
        message: "Authentication required.",
      });
    }

    const authorFilter = buildAuthorFilter(req.params.id);

    if (!authorFilter) {
      return res.status(404).json({
        success: false,
        message: "Author not found.",
      });
    }

    const currentUser = await users().findOne({ firebaseUid });

    if (!currentUser) {
      return res.status(404).json({
        success: false,
        message: "User profile not found in the database.",
      });
    }

    const author = await authors().findOne({
      ...authorFilter,
      verified: true,
    });

    if (!author) {
      return res.status(404).json({
        success: false,
        message: "Author not found.",
      });
    }

    if (!author.userId) {
      return res.status(404).json({
        success: false,
        message: "Author account not available.",
      });
    }

    const account = await users().findOne(
      { _id: author.userId },
      { projection: { displayName: 1, photoURL: 1, status: 1 } }
    );

    if (!account) {
      return res.status(404).json({
        success: false,
        message: "Author account not available.",
      });
    }

    if (account.status === "blocked") {
      return res.status(403).json({
        success: false,
        message: "This author cannot be contacted at the moment.",
      });
    }

    if (currentUser._id.equals(account._id)) {
      return res.status(400).json({
        success: false,
        message: "You cannot start a conversation with yourself.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Author chat target resolved successfully.",
      user: {
        _id: account._id,
        displayName: account.displayName ?? "",
        photoURL: account.photoURL ?? null,
      },
    });
  } catch (error) {
    next(error);
  }
};

const translateAndPatchMessage = async ( {messageId, text, senderId, receiverLanguage, receiverId, senderLanguage} ) => {
  try{
    
    const translatedText = await translateText(text, senderLanguage, receiverLanguage);
    
    const result = await messages().updateOne({
      _id: messageId,
      "textMessage.translationStatus": "pending",
    }, {
      $set: {
        "textMessage.translatedText": translatedText,
        "textMessage.translationStatus": "done",
        updatedAt: new Date()
      },
    });

    if (result.matchedCount === 0) return;

    io.to([
      `user:${receiverId}`,
      `user:${senderId}`,
    ]).emit("messageTranslated", {
      _id: messageId.toString(),
      translatedText
    })

  } catch (error) {
    console.error("Background translation failed:", error.message);

    try {
      const result = await messages().updateOne({
        _id: messageId,
        "textMessage.translationStatus": "pending",
      },{
        $set: {
          "textMessage.translationStatus": "failed",
          updatedAt: new Date(),
        }
      })

      if (result.matchedCount === 0) return;

      io.to([
        `user:${receiverId}`,
        `user:${senderId}`,
      ]).emit("messageTranslationFailed", {
        _id: messageId.toString()
      });

    } catch(error) {

      console.error(
        "Failed to update translation status",
        error.message
      )

    }

  }

};

export const getUsers = async (req, res, next) => {
  try {

    const firebaseUid = req.user.uid;
    const currentUser = await users().findOne({ firebaseUid });

    if (!currentUser) {
      return res.status(404).json({
        success: false,
        message: "User profile not found in the database.",
      });
    }

    const filteredUsers = await users()
      .find(
        {
          _id: { $ne: currentUser._id },
          status: "active",
        },
        {
          projection: {
            displayName: 1,
            email: 1,
            photoURL: 1,
            bio: 1,
            role: 1,
            language: 1,
            status: 1,
          },
        }
      )
      .toArray();

    return res.status(200).json({
      success: true,
      message: "Users retrieved successfully.",
      users: filteredUsers,
    });

  } catch (error) {
    next(error);
  }
};

export const getSideConversations = async (req, res, next) => {
  try {
    const firebaseUid = req.user?.uid;

    if (!firebaseUid) {
      return res.status(401).json({
        success: false,
        message: "Authentication required.",
      });
    }

    const currentUser = await users().findOne({ firebaseUid });

    if (!currentUser) {
      return res.status(404).json({
        success: false,
        message: "User not found.",
      });
    }

    const conversations = await messages()
      .aggregate([
        {
          $match: {
            $or: [
              { senderId: currentUser._id },
              { receiverId: currentUser._id },
            ],
          },
        },
        {
          $addFields: {
            otherUserId: {
              $cond: [
                { $eq: ["$senderId", currentUser._id] },
                "$receiverId",
                "$senderId",
              ],
            },
            lastMessage: {
              $cond: [
                { $eq: ["$senderId", currentUser._id] },
                {
                  $ifNull: [
                    "$textMessage.originalText",
                    null,
                  ],
                },
                {
                  $ifNull: [
                    "$textMessage.translatedText",
                    "$textMessage.originalText"
                  ],
                },
              ],
            },
          },
        },
        {
          $sort: {
            createdAt: -1,
            _id: -1,
          },
        },
        {
          $group: {
            _id: "$otherUserId",
            lastMessageAt: { $first: "$createdAt" },
            lastMessageId: { $first: "$_id" },
            lastMessage: { $first: "$lastMessage" },
            lastMessageSenderId: { $first: "$senderId" },
            lastMessageIsImage: {
              $first: {
                $and: [
                  { $eq: [{ $ifNull: ["$textMessage", null] }, null] },
                  { $ne: [{ $ifNull: ["$imageMessage", null] }, null] },
                ],
              },
            },
          },
        },
        {
          $lookup: {
            from: "users",
            localField: "_id",
            foreignField: "_id",
            as: "user",
          },
        },
        {
          $unwind: "$user",
        },
        {
          $project: {
            _id: "$user._id",
            displayName: "$user.displayName",
            photoURL: "$user.photoURL",
            lastMessageAt: 1,
            lastMessageId: 1,
            lastMessage: {
              $cond: [
                "$lastMessageIsImage",
                "[Image]",
                "$lastMessage",
              ],
            },
            lastMessageIsImage: 1,
            lastMessageSenderId: 1,
          },
        },
        {
          $sort: {
            lastMessageAt: -1,
            lastMessageId: -1,
          },
        },
      ])
      .toArray();

    return res.status(200).json({
      success: true,
      message: "Conversations retrieved successfully.",
      conversations,
    });
  } catch (error) {
    next(error);
  }
};

export const getMessages = async (req, res, next) => {
  try {
    const { id: userToChatId } = req.params;
    const firebaseUid = req.user?.uid;

    if (!firebaseUid) {
      return res.status(401).json({
        success: false,
        message: "Authentication required.",
      });
    }

    if (!ObjectId.isValid(userToChatId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid chat user ID.",
      });
    }

    const currentUser = await users().findOne({ firebaseUid });

    if (!currentUser) {
      return res.status(404).json({
        success: false,
        message: "User not found.",
      });
    }

    const chatUserId = new ObjectId(userToChatId);

    const chatUser = await users().findOne({
      _id: chatUserId,
    });

    if (!chatUser) {
      return res.status(404).json({
        success: false,
        message: "Chat user not found.",
      });
    }

    const allMessages = await messages()
      .find({
        $or: [
          {
            senderId: currentUser._id,
            receiverId: chatUserId,
          },
          {
            senderId: chatUserId,
            receiverId: currentUser._id,
          },
        ],
      })
      .sort({ createdAt: 1, _id: 1 })
      .toArray();

    return res.status(200).json({
      success: true,
      message: "Messages retrieved successfully.",
      messages: allMessages,
    });
  } catch (error) {
    next(error);
  }
};

export const sendMessage = async (req, res, next) => {
  try {
    const { text, image } = req.body;
    const { id: receiverId } = req.params;

    if (!receiverId || !ObjectId.isValid(receiverId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid receiver ID.",
      });
    }

    const firebaseUid = req.user?.uid;

    if (!firebaseUid) {
      return res.status(401).json({
        success: false,
        message: "Authentication required.",
      });
    }

    const currentUser = await users().findOne({ firebaseUid });

    if (!currentUser) {
      return res.status(404).json({
        success: false,
        message: "User not found.",
      });
    }

    const receiverUser = await users().findOne({
      _id: new ObjectId(receiverId),
    });

    if (!receiverUser) {
      return res.status(404).json({
        success: false,
        message: "Receiver not found.",
      });
    }

    if (currentUser._id.equals(receiverUser._id)) {
      return res.status(400).json({
        success: false,
        message: "You cannot send a message to yourself.",
      });
    }

    const senderId = currentUser._id;
    const receiverIdObject = receiverUser._id;

    let textMessage = null;
    let imageMessage = null;
    
    if (typeof text === "string" && text.trim()) {
      const senderLanguage = currentUser.language || "en";
      const receiverLanguage = receiverUser.language || "en";
    
      const originalText = text.trim();
    
      const sameLanguage =
        senderLanguage.toLowerCase() ===
        receiverLanguage.toLowerCase();
    
      textMessage = {
        originalText,
        translatedText: sameLanguage ? originalText : null,
        senderLanguage,
        receiverLanguage,
        translationStatus: sameLanguage ? "done" : "pending",
      };
    
    } else if (image) {
      imageMessage = image;
    
    } else {
      return res.status(400).json({
        success: false,
        message: "Text or image is required.",
      });
    }

    const newMessage = {
      senderId,
      receiverId: receiverIdObject,
      textMessage,
      imageMessage,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const result = await messages().insertOne(newMessage);
    const savedMessage = {
      ...newMessage,
      _id: result.insertedId.toString(),
      senderId: String(newMessage.senderId),
      receiverId: String(newMessage.receiverId),
    }

    io.to([`user:${savedMessage.receiverId}`, `user:${savedMessage.senderId}`,]
    ).emit("newMessage", savedMessage);

    
    if (textMessage?.translationStatus ===     "pending") {
      void translateAndPatchMessage({
        messageId: result.insertedId,
        text: textMessage.originalText,
        senderLanguage: textMessage.    senderLanguage,
        receiverLanguage: textMessage.    receiverLanguage,
        senderId: savedMessage.senderId,
        receiverId: savedMessage.receiverId,
      });
    }

    return res.status(201).json({
      success: true,
      message: "Message sent successfully.",
      data: {
        _id: result.insertedId,
        ...newMessage,
      },
    });
    
  } catch (error) {
    next(error);
  }
};
