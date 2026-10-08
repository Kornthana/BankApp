const express = require("express");
const cors = require("cors");
require("dotenv").config();

const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const pool = require("./db");

const app = express();

app.use(cors());
app.use(express.json());


// =========================================
// Home
// =========================================

app.get("/", (req, res) => {
    res.json({
        message: "MyBank API is running"
    });
});


// =========================================
// Test MySQL
// =========================================

app.get("/test-db", async (req, res) => {
    try {
        const [rows] = await pool.query("SELECT 1 AS result");

        res.json({
            message: "MySQL connected successfully",
            data: rows
        });

    } catch (error) {
        console.error("Database connection error:", error);

        res.status(500).json({
            message: "MySQL connection failed"
        });
    }
});


// =========================================
// Register
// =========================================

app.post("/api/auth/register", async (req, res) => {
    try {

        const {
            username,
            email,
            password,
            full_name
        } = req.body;


        // Check required fields
        if (!username || !email || !password || !full_name) {
            return res.status(400).json({
                message: "Please provide all required fields"
            });
        }


        // Check if username already exists
        const [existingUsername] = await pool.query(
            "SELECT id FROM users WHERE username = ?",
            [username]
        );

        if (existingUsername.length > 0) {
            return res.status(409).json({
                message: "Username already exists"
            });
        }


        // Check if email already exists
        const [existingEmail] = await pool.query(
            "SELECT id FROM users WHERE email = ?",
            [email]
        );

        if (existingEmail.length > 0) {
            return res.status(409).json({
                message: "Email already exists"
            });
        }


        // Hash password
        const hashedPassword = await bcrypt.hash(password, 10);


        // Insert user
        const [result] = await pool.query(
            `INSERT INTO users
      (username, email, password, full_name)
      VALUES (?, ?, ?, ?)`,
            [
                username,
                email,
                hashedPassword,
                full_name
            ]
        );


        res.status(201).json({
            message: "Registration successful",
            user: {
                id: result.insertId,
                username: username,
                email: email,
                full_name: full_name
            }
        });

    } catch (error) {

        console.error("Register error:", error);

        res.status(500).json({
            message: "Registration failed"
        });
    }
});

// =========================================
// Login
// =========================================

app.post("/api/auth/login", async (req, res) => {
    try {

        const {
            username,
            password
        } = req.body;


        // Check required fields
        if (!username || !password) {
            return res.status(400).json({
                message: "Please provide username and password"
            });
        }


        // Find user
        const [users] = await pool.query(
            "SELECT * FROM users WHERE username = ?",
            [username]
        );

        if (users.length === 0) {
            return res.status(401).json({
                message: "Invalid username or password"
            });
        }


        const user = users[0];


        // Check password
        const passwordMatch = await bcrypt.compare(
            password,
            user.password
        );

        if (!passwordMatch) {
            return res.status(401).json({
                message: "Invalid username or password"
            });
        }


        // Create JWT
        const token = jwt.sign(
            {
                userId: user.id,
                username: user.username
            },
            process.env.JWT_SECRET,
            {
                expiresIn: "1h"
            }
        );


        // Response
        res.json({
            message: "Login successful",
            token: token,
            user: {
                id: user.id,
                username: user.username,
                email: user.email,
                full_name: user.full_name
            }
        });

    } catch (error) {

        console.error("Login error:", error);

        res.status(500).json({
            message: "Login failed"
        });
    }
});

// =========================================
// Protected Test Route
// =========================================

const authMiddleware = require("./middleware/authMiddleware");

app.get("/api/protected", authMiddleware, (req, res) => {
    res.json({
        message: "You have access to protected data",
        user: req.user
    });
});

// =========================================
// Get My Accounts
// =========================================

app.get("/api/accounts", authMiddleware, async (req, res) => {
    try {

        const userId = req.user.userId;

        const [accounts] = await pool.query(
            `SELECT
        id,
        account_number,
        balance,
        created_at
      FROM accounts
      WHERE user_id = ?`,
            [userId]
        );

        res.json({
            message: "Accounts retrieved successfully",
            accounts: accounts
        });

    } catch (error) {

        console.error("Get accounts error:", error);

        res.status(500).json({
            message: "Failed to retrieve accounts"
        });

    }
});

// =========================================
// Get My Transactions
// =========================================

app.get("/api/transactions", authMiddleware, async (req, res) => {
  try {

    const userId = req.user.userId;

    const [transactions] = await pool.query(
      `SELECT
        transactions.id,
        transactions.type,
        transactions.amount,
        transactions.description,
        transactions.created_at
      FROM transactions
      INNER JOIN accounts
        ON transactions.account_id = accounts.id
      WHERE accounts.user_id = ?
      ORDER BY transactions.created_at DESC`,
      [userId]
    );

    res.json({
      message: "Transactions retrieved successfully",
      transactions: transactions
    });

  } catch (error) {

    console.error("Get transactions error:", error);

    res.status(500).json({
      message: "Failed to retrieve transactions"
    });

  }
});

// =========================================
// Deposit Money
// =========================================

app.post("/api/accounts/deposit", authMiddleware, async (req, res) => {
  const connection = await pool.getConnection();

  try {

    const userId = req.user.userId;
    const { amount } = req.body;

    // Check amount
    if (!amount || amount <= 0) {
      return res.status(400).json({
        message: "Amount must be greater than 0"
      });
    }

    // Start database transaction
    await connection.beginTransaction();

    // Find user's account
    const [accounts] = await connection.query(
      `SELECT id, balance
       FROM accounts
       WHERE user_id = ?
       LIMIT 1`,
      [userId]
    );

    if (accounts.length === 0) {
      await connection.rollback();

      return res.status(404).json({
        message: "Account not found"
      });
    }

    const account = accounts[0];

    // Update balance
    const newBalance =
      Number(account.balance) + Number(amount);

    await connection.query(
      `UPDATE accounts
       SET balance = ?
       WHERE id = ?`,
      [newBalance, account.id]
    );

    // Create transaction record
    await connection.query(
      `INSERT INTO transactions
       (account_id, type, amount, description)
       VALUES (?, 'deposit', ?, ?)`,
      [
        account.id,
        amount,
        "Deposit money"
      ]
    );

    // Commit
    await connection.commit();

    res.json({
      message: "Deposit successful",
      account: {
        id: account.id,
        balance: newBalance
      }
    });

  } catch (error) {

    await connection.rollback();

    console.error("Deposit error:", error);

    res.status(500).json({
      message: "Deposit failed"
    });

  } finally {

    connection.release();

  }
});

// =========================================
// Withdraw Money
// =========================================

app.post("/api/accounts/withdraw", authMiddleware, async (req, res) => {
  const connection = await pool.getConnection();

  try {

    const userId = req.user.userId;
    const { amount } = req.body;

    // Check amount
    if (!amount || amount <= 0) {
      return res.status(400).json({
        message: "Amount must be greater than 0"
      });
    }

    // Start database transaction
    await connection.beginTransaction();

    // Find user's account
    const [accounts] = await connection.query(
      `SELECT id, balance
       FROM accounts
       WHERE user_id = ?
       LIMIT 1`,
      [userId]
    );

    if (accounts.length === 0) {
      await connection.rollback();

      return res.status(404).json({
        message: "Account not found"
      });
    }

    const account = accounts[0];

    // Check sufficient balance
    if (Number(amount) > Number(account.balance)) {
      await connection.rollback();

      return res.status(400).json({
        message: "Insufficient balance"
      });
    }

    // Calculate new balance
    const newBalance =
      Number(account.balance) - Number(amount);

    // Update balance
    await connection.query(
      `UPDATE accounts
       SET balance = ?
       WHERE id = ?`,
      [newBalance, account.id]
    );

    // Create transaction record
    await connection.query(
      `INSERT INTO transactions
       (account_id, type, amount, description)
       VALUES (?, 'withdraw', ?, ?)`,
      [
        account.id,
        amount,
        "Withdraw money"
      ]
    );

    // Commit
    await connection.commit();

    res.json({
      message: "Withdrawal successful",
      account: {
        id: account.id,
        balance: newBalance
      }
    });

  } catch (error) {

    await connection.rollback();

    console.error("Withdraw error:", error);

    res.status(500).json({
      message: "Withdrawal failed"
    });

  } finally {

    connection.release();

  }
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
    console.log(`MyBank server running on port ${PORT}`);
});