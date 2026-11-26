const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const initSqlJs = require('sql.js');

const app = express();
const PORT = process.env.PORT || 3000;
const DATABASE_FILE = path.join(__dirname, 'fitqueue.db');
const LEGACY_DATA_FILE = path.join(__dirname, 'data.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
let SQL;
let db;
let writeQueue = Promise.resolve();
let transactionActive = false;
let pendingDatabaseWrite = false;

function run(sql, params = []) {
  if (params.length) {
    db.run(sql, params);
  } else {
    db.run(sql);
  }

  const changes = db.getRowsModified();
  if (/^(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(sql.trim()) && changes > 0) {
    if (transactionActive) {
      pendingDatabaseWrite = true;
    } else {
      persistDatabase();
    }
  }

  const lastIdResult = db.exec('SELECT last_insert_rowid() AS lastID');
  return {
    lastID: lastIdResult[0].values[0][0],
    changes
  };
}

function get(sql, params = []) {
  const statement = db.prepare(sql);
  try {
    if (params.length) {
      statement.bind(params);
    }
    return statement.step() ? statement.getAsObject() : undefined;
  } finally {
    statement.free();
  }
}

function all(sql, params = []) {
  const statement = db.prepare(sql);
  const rows = [];
  try {
    if (params.length) {
      statement.bind(params);
    }
    while (statement.step()) {
      rows.push(statement.getAsObject());
    }
    return rows;
  } finally {
    statement.free();
  }
}

function persistDatabase() {
  fs.writeFileSync(DATABASE_FILE, Buffer.from(db.export()));
}

function withTransaction(work) {
  const operation = writeQueue.then(async () => {
    await run('BEGIN IMMEDIATE');
    transactionActive = true;
    pendingDatabaseWrite = false;
    try {
      const result = await work();
      await run('COMMIT');
      transactionActive = false;
      if (pendingDatabaseWrite) {
        pendingDatabaseWrite = false;
        persistDatabase();
      }
      return result;
    } catch (error) {
      if (transactionActive) {
        try {
          await run('ROLLBACK');
        } finally {
          transactionActive = false;
          pendingDatabaseWrite = false;
        }
      }
      throw error;
    }
  });

  writeQueue = operation.catch(() => {});
  return operation;
}

function withRead(read) {
  const operation = writeQueue.then(read);
  writeQueue = operation.catch(() => {});
  return operation;
}

function createDefaultData() {
  return {
    users: [
      { username: 'manager', password: '123', role: 'manager', name: 'Store Manager' },
      { username: 'staff', password: '123', role: 'staff', name: 'Floor Staff' }
    ],
    products: [
      {
        id: 'P101',
        name: 'Classic Oxford Cotton Shirt',
        category: 'Shirt',
        section: 'Men Floor - Rack A2',
        price: 1499,
        sizes: { S: 4, M: 6, L: 2, XL: 0 }
      },
      {
        id: 'P102',
        name: 'Slim Fit Stretch Jeans',
        category: 'Jeans',
        section: 'Men Floor - Rack B1',
        price: 1999,
        sizes: { S: 2, M: 5, L: 4, XL: 1 }
      },
      {
        id: 'P103',
        name: 'Everyday Crew Neck T-Shirt',
        category: 'T-Shirt',
        section: 'Men Floor - Rack C3',
        price: 699,
        sizes: { S: 8, M: 10, L: 7, XL: 3 }
      },
      {
        id: 'P104',
        name: 'Printed Cotton Kurta',
        category: 'Ethnic',
        section: 'Ethnic Wear - Rack E1',
        price: 1799,
        sizes: { S: 3, M: 5, L: 4, XL: 2 }
      },
      {
        id: 'P105',
        name: 'Formal Slim Fit Trousers',
        category: 'Trousers',
        section: 'Men Floor - Rack D2',
        price: 1599,
        sizes: { S: 2, M: 4, L: 3, XL: 2 }
      },
      {
        id: 'P106',
        name: 'Lightweight Quilted Jacket',
        category: 'Jacket',
        section: 'Outerwear - Rack F1',
        price: 2499,
        sizes: { S: 1, M: 3, L: 2, XL: 1 }
      }
    ],
    trialRequests: [],
    orders: []
  };
}

function normalizeText(value) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
}

function normalizeCategory(value) {
  const category = normalizeText(value);
  const standardCategories = {
    shirt: 'Shirt',
    jeans: 'Jeans',
    't-shirt': 'T-Shirt',
    ethnic: 'Ethnic',
    trousers: 'Trousers',
    jacket: 'Jacket'
  };
  const key = category.toLowerCase();

  return standardCategories[key] || category.replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function normalizeSizes(value, allowEmpty) {
  if (!isRecord(value)) {
    return null;
  }

  const entries = Object.entries(value);
  if ((!allowEmpty && entries.length === 0) || entries.some(([size, quantity]) => (
    !normalizeText(size) ||
    !Number.isInteger(quantity) ||
    quantity < 0
  ))) {
    return null;
  }

  const sizes = {};
  for (const [size, quantity] of entries) {
    const normalizedSize = normalizeText(size).toUpperCase();
    if (Object.prototype.hasOwnProperty.call(sizes, normalizedSize)) {
      return null;
    }
    sizes[normalizedSize] = quantity;
  }

  return sizes;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseArray(data, key) {
  if (data[key] === undefined) {
    return [];
  }
  if (!Array.isArray(data[key])) {
    throw new Error(`Legacy data field "${key}" must be an array`);
  }
  return data[key];
}

function readLegacyData() {
  if (!fs.existsSync(LEGACY_DATA_FILE)) {
    return null;
  }

  const contents = fs.readFileSync(LEGACY_DATA_FILE, 'utf8');
  if (!contents.trim()) {
    return null;
  }

  const data = JSON.parse(contents);
  if (!isRecord(data)) {
    throw new Error('Legacy data file must contain a JSON object');
  }
  return data;
}

function insertProduct(product) {
  return run(
    `INSERT INTO products (id, name, category, section, price, sizes_json)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      product.id,
      product.name,
      product.category,
      product.section,
      product.price,
      JSON.stringify(product.sizes)
    ]
  );
}

function productFromRow(row) {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    section: row.section,
    price: row.price,
    sizes: JSON.parse(row.sizes_json)
  };
}

function trialRequestFromRow(row) {
  return JSON.parse(row.payload_json);
}

function orderFromRow(row) {
  return JSON.parse(row.payload_json);
}

async function seedDefaultUsers() {
  const users = createDefaultData().users;
  for (const user of users) {
    await run(
      `INSERT OR IGNORE INTO users (username, password, role, name)
       VALUES (?, ?, ?, ?)`,
      [user.username, user.password, user.role, user.name]
    );
  }
}

async function initializeDatabase() {
  SQL = await initSqlJs();
  const existingDatabase = fs.existsSync(DATABASE_FILE)
    ? fs.readFileSync(DATABASE_FILE)
    : null;
  db = existingDatabase && existingDatabase.length
    ? new SQL.Database(existingDatabase)
    : new SQL.Database();

  await run('PRAGMA foreign_keys = ON');
  await run(`CREATE TABLE IF NOT EXISTS users (
    username TEXT PRIMARY KEY,
    password TEXT NOT NULL,
    role TEXT NOT NULL,
    name TEXT NOT NULL
  )`);
  await run(`CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    section TEXT NOT NULL,
    price REAL NOT NULL,
    sizes_json TEXT NOT NULL
  )`);
  await run(`CREATE TABLE IF NOT EXISTS trial_requests (
    id TEXT PRIMARY KEY,
    timestamp TEXT NOT NULL,
    status TEXT NOT NULL,
    payload_json TEXT NOT NULL
  )`);
  await run(`CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    exit_pass_code TEXT COLLATE NOCASE UNIQUE,
    timestamp TEXT NOT NULL,
    verified INTEGER NOT NULL,
    payload_json TEXT NOT NULL
  )`);

  const legacyFileExists = fs.existsSync(LEGACY_DATA_FILE);
  const legacyData = readLegacyData();
  const counts = await get(`SELECT
    (SELECT COUNT(*) FROM users) AS users,
    (SELECT COUNT(*) FROM products) AS products,
    (SELECT COUNT(*) FROM trial_requests) AS trial_requests,
    (SELECT COUNT(*) FROM orders) AS orders`);
  const databaseIsEmpty = Object.values(counts).every((count) => count === 0);

  if (databaseIsEmpty) {
    await withTransaction(async () => {
      if (legacyData) {
        for (const user of parseArray(legacyData, 'users')) {
          await run(
            `INSERT INTO users (username, password, role, name)
             VALUES (?, ?, ?, ?)`,
            [user.username, user.password, user.role, user.name]
          );
        }

        for (const product of parseArray(legacyData, 'products')) {
          await insertProduct(product);
        }

        for (const request of parseArray(legacyData, 'trialRequests')) {
          await run(
            `INSERT INTO trial_requests (id, timestamp, status, payload_json)
             VALUES (?, ?, ?, ?)`,
            [request.id, request.timestamp, request.status, JSON.stringify(request)]
          );
        }

        for (const order of parseArray(legacyData, 'orders')) {
          await run(
            `INSERT INTO orders (id, exit_pass_code, timestamp, verified, payload_json)
             VALUES (?, ?, ?, ?, ?)`,
            [
              order.id,
              order.exitPassCode || null,
              order.timestamp,
              order.verified === true ? 1 : 0,
              JSON.stringify(order)
            ]
          );
        }
      }

      await seedDefaultUsers();
      const productCount = await get('SELECT COUNT(*) AS count FROM products');
      if (productCount.count === 0) {
        for (const product of createDefaultData().products) {
          await insertProduct(product);
        }
      }
    });

    if (legacyFileExists) {
      fs.unlinkSync(LEGACY_DATA_FILE);
      console.log('Migrated legacy data.json into fitqueue.db and removed data.json.');
    }
  } else {
    await withTransaction(async () => {
      await seedDefaultUsers();
      const productCount = await get('SELECT COUNT(*) AS count FROM products');
      if (productCount.count === 0) {
        for (const product of createDefaultData().products) {
          await insertProduct(product);
        }
      }
    });

    if (legacyFileExists) {
      console.warn('Legacy data.json was retained because fitqueue.db already contains data.');
    }
  }

  persistDatabase();
}

function findProduct(products, id) {
  const normalizedId = normalizeText(id).toUpperCase();
  return products.find((product) => String(product.id).toUpperCase() === normalizedId);
}

async function getProduct(id) {
  const row = await get('SELECT * FROM products WHERE UPPER(id) = UPPER(?)', [normalizeText(id)]);
  return row ? productFromRow(row) : null;
}

async function getProducts() {
  const rows = await all('SELECT * FROM products ORDER BY rowid');
  return rows.map(productFromRow);
}

function newestFirst(items) {
  return [...items].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
}

function nextProductId(products) {
  const usedIds = new Set(products.map((product) => String(product.id).toUpperCase()));
  let number = products.reduce((highest, product) => {
    const match = /^P(\d+)$/i.exec(String(product.id));
    return match ? Math.max(highest, Number(match[1])) : highest;
  }, 100);

  let id;
  do {
    id = `P${++number}`;
  } while (usedIds.has(id));

  return id;
}

function generateExitPassCode(codes) {
  const usedCodes = new Set(codes.map((code) => String(code || '').toUpperCase()));
  const start = crypto.randomInt(0, 10000);

  for (let offset = 0; offset < 10000; offset += 1) {
    const code = `EXIT-${String((start + offset) % 10000).padStart(4, '0')}`;
    if (!usedCodes.has(code)) {
      return code;
    }
  }

  return null;
}

class ApiError extends Error {
  constructor(statusCode, body) {
    super(body.error || body.warning || 'Request failed');
    this.statusCode = statusCode;
    this.body = body;
  }
}

function apiError(statusCode, message, extra = {}) {
  return new ApiError(statusCode, { success: false, error: message, ...extra });
}

function badRequest(res, message) {
  return res.status(400).json({ success: false, error: message });
}

function asyncRoute(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

app.use(express.json());
app.use(express.static(PUBLIC_DIR));

app.post('/api/login', asyncRoute(async (req, res) => {
  const { username, password } = req.body || {};
  const user = typeof username === 'string' && typeof password === 'string'
    ? await withRead(() => get(
      'SELECT username, role, name FROM users WHERE username = ? AND password = ?',
      [username, password]
    ))
    : null;

  if (!user) {
    return res.status(401).json({ success: false, error: 'Invalid username or password' });
  }

  return res.json({
    success: true,
    user: { username: user.username, role: user.role, name: user.name }
  });
}));

app.get('/api/products', asyncRoute(async (req, res) => {
  res.json(await withRead(getProducts));
}));

app.get('/api/products/:id', asyncRoute(async (req, res) => {
  const product = await withRead(() => getProduct(req.params.id));
  if (!product) {
    return res.status(404).json({ success: false, error: 'Product not found' });
  }
  return res.json(product);
}));

app.post('/api/products', asyncRoute(async (req, res) => {
  const { name, category, section, price, sizes } = req.body || {};
  const normalizedName = normalizeText(name);
  const normalizedCategory = normalizeCategory(category);
  const normalizedSection = normalizeText(section);
  const normalizedStock = normalizeSizes(sizes, true);

  if (!normalizedName || !normalizedCategory || !normalizedSection) {
    return badRequest(res, 'Name, category, and section are required');
  }
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) {
    return badRequest(res, 'Price must be a positive number');
  }
  if (!normalizedStock) {
    return badRequest(res, 'Sizes must map size names to non-negative whole-number stock counts');
  }

  const product = await withTransaction(async () => {
    const products = await getProducts();
    const newProduct = {
      id: nextProductId(products),
      name: normalizedName,
      category: normalizedCategory,
      section: normalizedSection,
      price,
      sizes: normalizedStock
    };
    await insertProduct(newProduct);
    return newProduct;
  });

  return res.status(201).json(product);
}));

app.patch('/api/products/:id/stock', asyncRoute(async (req, res) => {
  const updatedSizes = normalizeSizes(req.body && req.body.sizes, false);
  if (!updatedSizes) {
    return badRequest(res, 'Provide a sizes object with non-negative whole-number stock counts');
  }

  const product = await withTransaction(async () => {
    const currentProduct = await getProduct(req.params.id);
    if (!currentProduct) {
      throw apiError(404, 'Product not found');
    }

    currentProduct.sizes = { ...currentProduct.sizes, ...updatedSizes };
    await run('UPDATE products SET sizes_json = ? WHERE id = ?', [
      JSON.stringify(currentProduct.sizes),
      currentProduct.id
    ]);
    return currentProduct;
  });

  return res.json(product);
}));

app.get('/api/trial-requests', asyncRoute(async (req, res) => {
  const rows = await withRead(() => all('SELECT payload_json FROM trial_requests'));
  return res.json(newestFirst(rows.map(trialRequestFromRow)));
}));

app.post('/api/trial-requests', asyncRoute(async (req, res) => {
  const { roomNumber, productId, requestedSize, note } = req.body || {};
  const normalizedRoom = normalizeText(String(roomNumber === undefined ? '' : roomNumber));
  const normalizedProductId = normalizeText(productId).toUpperCase();
  const normalizedSize = normalizeText(requestedSize).toUpperCase();

  if (!normalizedRoom || !normalizedProductId || !normalizedSize) {
    return badRequest(res, 'Room number, product ID, and requested size are required');
  }
  if (note !== undefined && typeof note !== 'string') {
    return badRequest(res, 'Note must be a string');
  }

  const trialRequest = await withTransaction(async () => {
    const product = await getProduct(normalizedProductId);
    if (!product) {
      throw apiError(404, 'Product not found');
    }

    const request = {
      id: crypto.randomUUID(),
      roomNumber: normalizedRoom,
      productId: product.id,
      productName: product.name,
      section: product.section,
      requestedSize: normalizedSize,
      note: normalizeText(note || ''),
      status: 'Pending',
      timestamp: new Date().toISOString()
    };
    await run(
      `INSERT INTO trial_requests (id, timestamp, status, payload_json)
       VALUES (?, ?, ?, ?)`,
      [request.id, request.timestamp, request.status, JSON.stringify(request)]
    );
    return request;
  });

  return res.status(201).json(trialRequest);
}));

app.patch('/api/trial-requests/:id', asyncRoute(async (req, res) => {
  const status = normalizeText(req.body && req.body.status);
  if (!status) {
    return badRequest(res, 'A non-empty status is required');
  }

  const trialRequest = await withTransaction(async () => {
    const row = await get('SELECT payload_json FROM trial_requests WHERE id = ?', [req.params.id]);
    if (!row) {
      throw apiError(404, 'Trial request not found');
    }

    const request = trialRequestFromRow(row);
    request.status = status;
    await run(
      'UPDATE trial_requests SET status = ?, payload_json = ? WHERE id = ?',
      [status, JSON.stringify(request), req.params.id]
    );
    return request;
  });

  return res.json(trialRequest);
}));

app.get('/api/orders', asyncRoute(async (req, res) => {
  const rows = await withRead(() => all('SELECT payload_json FROM orders'));
  return res.json(newestFirst(rows.map(orderFromRow)));
}));

app.post('/api/orders', asyncRoute(async (req, res) => {
  const { items, paymentMethod } = req.body || {};
  if (!Array.isArray(items) || items.length === 0) {
    return badRequest(res, 'At least one order item is required');
  }
  if (!normalizeText(paymentMethod)) {
    return badRequest(res, 'Payment method is required');
  }

  const order = await withTransaction(async () => {
    const products = await getProducts();
    const orderItems = [];
    const quantitiesByStock = new Map();

    for (const item of items) {
      if (!isRecord(item)) {
        throw apiError(400, 'Each item must include a product ID, size, and positive quantity');
      }

      const productId = normalizeText(item.productId).toUpperCase();
      const size = normalizeText(item.size).toUpperCase();
      const quantity = item.qty;
      if (!productId || !size || !Number.isInteger(quantity) || quantity <= 0) {
        throw apiError(400, 'Each item must include a product ID, size, and positive whole-number quantity');
      }

      const product = findProduct(products, productId);
      if (!product) {
        throw apiError(404, `Product ${productId} not found`);
      }
      if (!isRecord(product.sizes) || !Object.prototype.hasOwnProperty.call(product.sizes, size)) {
        throw apiError(400, `Size ${size} is not available for product ${product.id}`);
      }

      const stockKey = `${product.id}:${size}`;
      quantitiesByStock.set(stockKey, (quantitiesByStock.get(stockKey) || 0) + quantity);
      orderItems.push({
        productId: product.id,
        productName: product.name,
        size,
        qty: quantity,
        unitPrice: product.price,
        lineTotal: product.price * quantity
      });
    }

    for (const [stockKey, quantity] of quantitiesByStock) {
      const separator = stockKey.lastIndexOf(':');
      const productId = stockKey.slice(0, separator);
      const size = stockKey.slice(separator + 1);
      const product = findProduct(products, productId);
      if (product.sizes[size] < quantity) {
        throw apiError(409, `Insufficient stock for product ${product.id}, size ${size}`);
      }
    }

    const codeRows = await all('SELECT exit_pass_code FROM orders');
    const exitPassCode = generateExitPassCode(codeRows.map((row) => row.exit_pass_code));
    if (!exitPassCode) {
      throw apiError(503, 'No unused exit pass codes are available');
    }

    for (const [stockKey, quantity] of quantitiesByStock) {
      const separator = stockKey.lastIndexOf(':');
      const productId = stockKey.slice(0, separator);
      const size = stockKey.slice(separator + 1);
      const product = findProduct(products, productId);
      product.sizes[size] -= quantity;
      await run('UPDATE products SET sizes_json = ? WHERE id = ?', [
        JSON.stringify(product.sizes),
        product.id
      ]);
    }

    const newOrder = {
      id: crypto.randomUUID(),
      items: orderItems,
      totalAmount: orderItems.reduce((total, item) => total + item.lineTotal, 0),
      paymentMethod: normalizeText(paymentMethod),
      timestamp: new Date().toISOString(),
      exitPassCode,
      verified: false
    };
    await run(
      `INSERT INTO orders (id, exit_pass_code, timestamp, verified, payload_json)
       VALUES (?, ?, ?, ?, ?)`,
      [
        newOrder.id,
        newOrder.exitPassCode,
        newOrder.timestamp,
        0,
        JSON.stringify(newOrder)
      ]
    );
    return newOrder;
  });

  return res.status(201).json(order);
}));

app.patch('/api/orders/verify/:code', asyncRoute(async (req, res) => {
  const code = normalizeText(req.params.code).toUpperCase();
  const order = await withTransaction(async () => {
    const row = await get(
      'SELECT id, payload_json FROM orders WHERE exit_pass_code = ? COLLATE NOCASE',
      [code]
    );
    if (!row) {
      throw apiError(404, 'Order not found');
    }

    const existingOrder = orderFromRow(row);
    if (existingOrder.verified === true) {
      throw new ApiError(409, {
        success: false,
        alreadyVerified: true,
        warning: 'This exit pass has already been verified and cannot be used again.'
      });
    }

    existingOrder.verified = true;
    await run('UPDATE orders SET verified = 1, payload_json = ? WHERE id = ?', [
      JSON.stringify(existingOrder),
      row.id
    ]);
    return existingOrder;
  });

  return res.json(order);
}));

app.use((err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }

  if (err instanceof ApiError) {
    return res.status(err.statusCode).json(err.body);
  }
  if (err instanceof SyntaxError && Object.prototype.hasOwnProperty.call(err, 'body')) {
    return res.status(400).json({ success: false, error: 'Invalid JSON body' });
  }

  console.error('Request failed:', err);
  return res.status(500).json({ success: false, error: 'Internal server error' });
});

async function startServer() {
  await initializeDatabase();
  app.listen(PORT, () => {
    console.log(`FitQueue Store server running at http://localhost:${PORT}`);
  });
}

startServer().catch((error) => {
  console.error('Failed to initialize FitQueue SQLite database:', error);
  if (db) {
    db.close();
  }
  process.exitCode = 1;
});
