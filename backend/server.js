
require('dotenv').config();


const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const Groq = require('groq-sdk');
const path = require('path');


const config = require('./config');

const Client = require('./models/Client');
const Session = require('./models/Session');
const ChatMessage = require('./models/ChatMessage');

const app = express();

const PORT = process.env.PORT || 5000;

// ==========================================
// SECURITY & MIDDLEWARE
// ==========================================

app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: false,
    frameguard: false,
  })
);

app.use(cors());

app.use(express.json());

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Too many requests from this IP, please try again later.',
  },
});

app.use('/api/', apiLimiter);

app.use(express.static(path.join(__dirname, 'public')));

// ==========================================
// GROQ SETUP
// ==========================================

const groqApiKey = process.env.GROQ_API_KEY;

if (!groqApiKey) {
  console.warn(
    'WARNING: GROQ_API_KEY is not defined in the environment.'
  );
}

const groq = new Groq({
  apiKey: groqApiKey || 'placeholder_key',
});

// ==========================================
// DATABASE
// ==========================================

const mongoUri =
  process.env.MONGO_URI ||
  'mongodb://127.0.0.1:27017/novadesk_assistant';

mongoose
  .connect(mongoUri)
  .then(() => console.log('Successfully connected to MongoDB.'))
  .catch((err) =>
    console.error('MongoDB connection failure:', err)
  );

// ==========================================
// WIDGET ENDPOINTS
// ==========================================

/**
 * @route POST /api/widget/onboard
 */
app.post('/api/widget/onboard', async (req, res) => {
  const { name, role, objective } = req.body;

  console.log(
    `[WIDGET] [ONBOARD] Request received to onboard client: "${name}" (${role}) | Objective: "${objective}"`
  );

  try {
    if (!name || !role || !objective) {
      return res.status(400).json({
        error: 'Name, role, and objective are all required.',
      });
    }

    // Create Client
    const newClient = new Client({
      name,
      role,
      objective,
    });

    const savedClient = await newClient.save();

    // Create Session
    const newSession = new Session({
      clientId: savedClient._id,
    });

    const savedSession = await newSession.save();

    console.log(
      `[WIDGET] [ONBOARD] [SUCCESS] Onboarded "${savedClient.name}". Created Session ID: ${savedSession._id}`
    );

    return res.status(201).json({
      message: 'Onboarding completed successfully.',
      clientId: savedClient._id,
      conversationId: savedSession._id,
      clientName: savedClient.name,
    });
  } catch (error) {
    console.error(
      '[WIDGET] [ONBOARD] [ERROR] Failed to complete onboarding:',
      error
    );

    return res.status(500).json({
      error: 'Failed to complete client onboarding.',
    });
  }
});

/**
 * @route GET /api/widget/history/:clientId
 */
app.get('/api/widget/history/:clientId', async (req, res) => {
  const { clientId } = req.params;

  console.log(
    `[WIDGET] [HISTORY] Fetching history logs for client ID: ${clientId}`
  );

  try {
    if (!mongoose.Types.ObjectId.isValid(clientId)) {
      return res.status(400).json({
        error: 'Invalid client ID.',
      });
    }

    const client = await Client.findById(clientId);

    if (!client) {
      return res.status(404).json({
        error: 'Client not found.',
      });
    }

    const session = await Session.findOne({
      clientId,
    }).sort({ createdAt: -1 });

    if (!session) {
      return res.status(200).json({
        clientName: client.name,
        conversationId: null,
        messages: [],
      });
    }

    const messages = await ChatMessage.find({
      conversationId: session._id,
    }).sort({
      createdAt: 1,
    });

    console.log(
      `[WIDGET] [HISTORY] [SUCCESS] Retrieved ${messages.length} messages for client "${client.name}".`
    );

    return res.status(200).json({
      clientName: client.name,
      conversationId: session._id,

      messages: messages.map((msg) => ({
        sender: msg.sender,
        text: msg.text,
        createdAt: msg.createdAt,
      })),
    });
  } catch (error) {
    console.error(
      '[WIDGET] [HISTORY] [ERROR] Failed to fetch chat history:',
      error
    );

    return res.status(500).json({
      error: 'Failed to retrieve conversation history.',
    });
  }
});

/**
 * @route POST /api/widget/chat
 */
app.post('/api/widget/chat', async (req, res) => {
  const { clientId, conversationId, text } = req.body;

  console.log(
    `\n================== [CHAT PIPELINE START] ==================`
  );

  console.log(
    `[WIDGET] [CHAT] New message received from client ID: ${clientId}`
  );

  console.log(`[WIDGET] [CHAT] Message Text: "${text}"`);

  try {
    if (!clientId || !conversationId || !text) {
      return res.status(400).json({
        error: 'clientId, conversationId, and text are required.',
      });
    }

    if (
      !mongoose.Types.ObjectId.isValid(clientId) ||
      !mongoose.Types.ObjectId.isValid(conversationId)
    ) {
      return res.status(400).json({
        error: 'Invalid client or conversation ID.',
      });
    }

    // Load Client
    const client = await Client.findById(clientId);

    if (!client) {
      return res.status(404).json({
        error: 'Client profile not found.',
      });
    }

    console.log(
      `[WIDGET] [CHAT] Loaded Context -> Name: "${client.name}" | Role: "${client.role}" | Objective: "${client.objective}"`
    );

    // Save User Message
    const clientMessage = new ChatMessage({
      conversationId,
      sender: 'client',
      text,
    });

    await clientMessage.save();

    console.log(
      `[WIDGET] [CHAT] Client message saved to database.`
    );

    // Fetch Message History
    const pastMessages = await ChatMessage.find({
      conversationId,
    })
      .sort({ createdAt: 1 })
      .limit(20);

    const formattedChatHistory = pastMessages.map((msg) => ({
      role: msg.sender === 'client' ? 'user' : 'assistant',
      content: msg.text,
    }));

    // System Context
    const clientContext = `
[CLIENT PROFILE FOR PERSONALIZATION]:
- Client Name: ${client.name}
- Role: ${client.role}
- Primary Objective: ${client.objective}

Please customize all your responses according to this client profile.
`;

    const fullSystemInstructions = `
${config.SYSTEM_PROMPT}

${clientContext}
`;

    const promptMessages = [
      {
        role: 'system',
        content: fullSystemInstructions,
      },

      ...formattedChatHistory,
    ];

    // ==========================================
    // GROQ RESPONSE
    // ==========================================

    let aiReplyText =
      "I'm having trouble connecting right now. Please try again soon!";

    if (groqApiKey) {
      try {
        console.log(
          `[WIDGET] [CHAT] Dispatching prompt to Groq model: "${config.GROQ_MODEL}"`
        );

        const completion =
          await groq.chat.completions.create({
            messages: promptMessages,
            model: config.GROQ_MODEL,
            temperature: 0.7,
            max_tokens: 1024,
          });

        aiReplyText =
          completion.choices[0].message.content;

        console.log(
          `[WIDGET] [CHAT] Groq response received successfully.`
        );
      } catch (groqErr) {
        console.error(
          '[WIDGET] [CHAT] [ERROR] Groq API call failed:',
          groqErr
        );

        aiReplyText =
          'I encountered an API configuration issue.';
      }
    } else {
      console.log(
        `[WIDGET] [CHAT] [DEMO MODE] No GROQ_API_KEY found.`
      );

      aiReplyText = `[Demo Mode] Hi ${client.name}! I received your message: "${text}". Configure GROQ_API_KEY in the backend .env file to enable AI responses.`;
    }

    // Save AI Reply
    const aiMessage = new ChatMessage({
      conversationId,
      sender: 'ai',
      text: aiReplyText,
    });

    await aiMessage.save();

    console.log(
      `[WIDGET] [CHAT] AI response saved to database.`
    );

    console.log(
      `================== [CHAT PIPELINE END] ==================\n`
    );

    return res.status(200).json({
      reply: aiReplyText,
    });
  } catch (error) {
    console.error(
      '[WIDGET] [CHAT] [ERROR] General exception in chat handler:',
      error
    );

    console.log(
      `================== [CHAT PIPELINE END] ==================\n`
    );

    return res.status(500).json({
      error: 'Failed to process chat message.',
    });
  }
});

// ==========================================
// ADMIN ENDPOINTS
// ==========================================

/**
 * @route GET /api/analytics
 */
app.get('/api/analytics', async (req, res) => {
  console.log(
    `[ADMIN] [ANALYTICS] Request to fetch dashboard analytics overview.`
  );

  try {
    const totalClients =
      await Client.countDocuments();

    const totalSessions =
      await Session.countDocuments();

    const totalMessages =
      await ChatMessage.countDocuments();

    const roleBreakdown =
      await Client.aggregate([
        {
          $group: {
            _id: '$role',
            count: { $sum: 1 },
          },
        },

        {
          $sort: {
            count: -1,
          },
        },

        {
          $limit: 5,
        },
      ]);

    return res.status(200).json({
      totalClients,
      totalSessions,
      totalMessages,
      roleBreakdown,
    });
  } catch (error) {
    console.error(
      '[ADMIN] [ANALYTICS] [ERROR] Failed to fetch analytics:',
      error
    );

    return res.status(500).json({
      error: 'Failed to fetch dashboard metrics.',
    });
  }
});

/**
 * @route GET /api/conversations
 */
app.get('/api/conversations', async (req, res) => {
  console.log(
    `[ADMIN] [CONVERSATIONS] Request to list all sessions...`
  );

  try {
    const sessions = await Session.find()
      .populate('clientId')
      .sort({ createdAt: -1 });

    return res.status(200).json(sessions);
  } catch (error) {
    console.error(
      '[ADMIN] [CONVERSATIONS] [ERROR] Failed to list sessions:',
      error
    );

    return res.status(500).json({
      error: 'Failed to fetch sessions.',
    });
  }
});

/**
 * @route GET /api/conversations/:id
 */
app.get('/api/conversations/:id', async (req, res) => {
  const { id } = req.params;

  console.log(
    `[ADMIN] [CONVERSATIONS] Request to load session ID: ${id}`
  );

  try {
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        error: 'Invalid session ID.',
      });
    }

    const session = await Session.findById(id)
      .populate('clientId');

    if (!session) {
      return res.status(404).json({
        error: 'Session not found.',
      });
    }

    const messages = await ChatMessage.find({
      conversationId: id,
    }).sort({
      createdAt: 1,
    });

    console.log(
      `[ADMIN] [CONVERSATIONS] Loaded ${messages.length} messages for "${session.clientId?.name || 'Anonymous'}"`
    );

    return res.status(200).json({
      session,
      messages,
    });
  } catch (error) {
    console.error(
      '[ADMIN] [CONVERSATIONS] [ERROR] Failed to fetch session logs:',
      error
    );

    return res.status(500).json({
      error: 'Failed to retrieve session logs.',
    });
  }
});

// ==========================================
// FRONTEND DEPLOYMENT
// ==========================================

const frontendBuildPath = path.join(
  __dirname,
  '..',
  'frontend',
  'dist'
);

app.use(express.static(frontendBuildPath));

app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api')) {
    return next();
  }

  res.sendFile(
    path.join(frontendBuildPath, 'index.html'),
    (err) => {
      if (err) {
        res.status(200).send(
          'NovaDesk Backend running. Frontend dist not detected. Use npm run dev for development.'
        );
      }
    }
  );
});

// ==========================================
// START SERVER
// ==========================================

app.listen(PORT, () => {
  console.log(`=======================================================`);
  console.log(` NOVADESK IS LIVE ON PORT ${PORT}`);
  console.log(` Running API server and static assets...`);
  console.log(
    ` Default Admin Password configured: "${config.ADMIN_PASSWORD}"`
  );
  console.log(`=======================================================`);
});
