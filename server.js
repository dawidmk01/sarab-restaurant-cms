const express = require('express');
const path = require('path');
const session = require('express-session');
const db = require('./database/db');
const adminRoutes = require('./routes/adminRoutes');
const i18n = require('./i18n');
const { filled, isEmail, inRange, sendInvalid } = require('./validate');

const app = express();
const PORT = process.env.PORT || 3000;

// Setup EJS view engine
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Body parsers for form submissions and JSON
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// Session configuration for authentication
app.use(session({
    // Sekret ze zmiennej SESSION_SECRET (bez niej losowy przy starcie)
    secret: process.env.SESSION_SECRET || require('crypto').randomBytes(32).toString('hex'),
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 1000 * 60 * 60 * 24, sameSite: 'lax' } // 24 hours
}));

// Jezyk portalu klienta (PL/EN)
app.use(i18n);

// Pass user session data, visible client navigation tabs, and active route to all templates
app.use((req, res, next) => {
    res.locals.currentUser = req.session.user || null;
    res.locals.currentPath = req.path;
    res.locals.activeTab = '';
    res.locals.navPages = db.prepare('SELECT * FROM site_pages WHERE is_visible = 1 ORDER BY sort_order ASC').all();
    // Dane kontaktowe i godziny do naglowka i stopki
    res.locals.info = getRestaurantInfo();
    res.locals.openingHours = db.prepare('SELECT * FROM opening_hours ORDER BY sort_order ASC').all();
    next();
});

// 1. Static assets for client (CSS, images, JS, webfonts)
app.use(express.static(path.join(__dirname, 'client'), { index: false }));

// 2. Static assets for AdminLTE (CSS, JS, Assets) - without auto-serving index.html
app.use('/admin', express.static(path.join(__dirname, 'admin'), { index: false }));

// 3. Mount Admin CMS router
app.use('/admin', adminRoutes);

// Helper to get restaurant info from DB
function getRestaurantInfo() {
    const rows = db.prepare('SELECT key, value FROM restaurant_info').all();
    const info = {};
    rows.forEach(r => { info[r.key] = r.value; });
    return info;
}

// Helper to get client subpage configuration
function getPageConfig(slug) {
    return db.prepare('SELECT * FROM site_pages WHERE slug = ?').get(slug);
}

function sendPageDisabled(res) {
    return res.status(404).send(`
        <!DOCTYPE html>
        <html lang="pl">
        <head><meta charset="UTF-8"><title>Strona niedostępna</title>
        <link href="/css/bootstrap.min.css" rel="stylesheet"></head>
        <body class="bg-light d-flex align-items-center justify-content-center" style="min-height:100vh;">
            <div class="text-center p-5 bg-white rounded shadow-sm" style="max-width:480px;">
                <h2 class="mb-3">Podstrona wyłączona</h2>
                <p class="text-muted mb-4">Ta zakładka została tymczasowo ukryta przez właściciela restauracji.</p>
                <a href="/" class="btn btn-danger">Wróć na stronę główną</a>
            </div>
        </body>
        </html>
    `);
}

// ==========================================
// CLIENT ROUTES (Sarab Restaurant Website)
// ==========================================

// 1. Home page
app.get('/', (req, res) => {
    const pageConfig = getPageConfig('home');
    if (!pageConfig || pageConfig.is_visible === 0) return sendPageDisabled(res);

    const categories = db.prepare('SELECT * FROM categories').all();
    const dishes = db.prepare(`
        SELECT m.*, c.name as category_name, c.slug as category_slug
        FROM menu_items m
        JOIN categories c ON m.category_id = c.id
        WHERE m.is_active = 1
        ORDER BY m.is_dish_of_the_day DESC, m.id ASC
        LIMIT 6
    `).all();
    const reviews = db.prepare('SELECT * FROM reviews WHERE is_approved = 1 ORDER BY id DESC LIMIT 4').all();
    const info = getRestaurantInfo();

    res.render('client/index', {
        title: 'Sarab - Fast Food & Restaurant',
        activePage: 'home',
        pageConfig,
        categories,
        dishes,
        reviews,
        info
    });
});

// 2. About Us page
app.get('/about', (req, res) => {
    const pageConfig = getPageConfig('about');
    if (!pageConfig || pageConfig.is_visible === 0) return sendPageDisabled(res);

    const chefs = db.prepare('SELECT * FROM chefs').all();
    const info = getRestaurantInfo();
    const aboutFeatures = db.prepare('SELECT * FROM about_features ORDER BY sort_order ASC, id ASC').all();
    const aboutTimeline = db.prepare('SELECT * FROM about_timeline ORDER BY year ASC, id ASC').all();
    const aboutGallery = db.prepare('SELECT * FROM about_gallery ORDER BY sort_order ASC, id ASC').all();

    res.render('client/about', {
        title: 'About Us - Sarab Restaurant',
        activePage: 'about',
        pageConfig,
        chefs,
        info,
        aboutFeatures,
        aboutTimeline,
        aboutGallery
    });
});

// 3. Menu page (Full dynamic menu)
app.get('/menu', (req, res) => {
    const pageConfig = getPageConfig('menu');
    if (!pageConfig || pageConfig.is_visible === 0) return sendPageDisabled(res);

    const categories = db.prepare('SELECT * FROM categories').all();
    const dishes = db.prepare(`
        SELECT m.*, c.name as category_name, c.slug as category_slug
        FROM menu_items m
        JOIN categories c ON m.category_id = c.id
        WHERE m.is_active = 1
        ORDER BY m.is_dish_of_the_day DESC, m.category_id ASC, m.id ASC
    `).all();

    const dishOfTheDay = db.prepare(`
        SELECT m.*, c.name as category_name
        FROM menu_items m
        JOIN categories c ON m.category_id = c.id
        WHERE m.is_dish_of_the_day = 1 AND m.is_active = 1
        LIMIT 1
    `).get() || dishes[0] || null;

    res.render('client/menu', {
        title: 'Our Menu - Sarab Restaurant',
        activePage: 'menu',
        pageConfig,
        categories,
        dishes,
        dishOfTheDay,
        info: getRestaurantInfo(),
        selectedCategory: req.query.category || 'all'
    });
});

// 4. Chefs page
app.get('/chefs', (req, res) => {
    const pageConfig = getPageConfig('chefs');
    if (!pageConfig || pageConfig.is_visible === 0) return sendPageDisabled(res);

    const info = getRestaurantInfo();
    // Tylko kucharze wybrani przez wlasciciela
    const chefs = db.prepare('SELECT * FROM chefs WHERE is_featured = 1 ORDER BY id ASC LIMIT 4').all();

    res.render('client/chefs', {
        title: 'Our Chefs - Sarab Restaurant',
        activePage: 'chefs',
        pageConfig,
        chefs,
        info
    });
});

// 5. Reservation page (View & Form Submission)
app.get('/reservation', (req, res) => {
    const pageConfig = getPageConfig('reservation');
    if (!pageConfig || pageConfig.is_visible === 0) return sendPageDisabled(res);

    const openingHours = db.prepare('SELECT * FROM opening_hours ORDER BY sort_order ASC').all();
    const info = getRestaurantInfo();

    res.render('client/reservation', {
        title: 'Table Reservation - Sarab Restaurant',
        activePage: 'reservation',
        pageConfig,
        openingHours,
        info,
        booked: req.query.booked === '1'
    });
});

app.post('/reservation', (req, res) => {
    const pageConfig = getPageConfig('reservation');
    if (!pageConfig || pageConfig.is_visible === 0) return sendPageDisabled(res);

    const { full_name, phone, email, guests, reservation_date, reservation_time, special_requests } = req.body;

    // Walidacja: wymagane pola, e-mail, 1-20 gosci, data nie z przeszlosci
    const today = new Date().toISOString().slice(0, 10);
    if (!filled(full_name) || !filled(phone) || !isEmail(email) || !inRange(guests, 1, 20)
        || !/^\d{4}-\d{2}-\d{2}$/.test(reservation_date || '') || reservation_date < today || !filled(reservation_time)) {
        return sendInvalid(res, 'Please fill in all required fields. The date cannot be in the past and the number of guests must be 1-20.');
    }

    db.prepare(`
        INSERT INTO reservations (full_name, phone, email, guests, reservation_date, reservation_time, special_requests, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')
    `).run(full_name, phone, email, parseInt(guests), reservation_date, reservation_time, special_requests || '');

    res.redirect('/reservation?booked=1');
});

// 6. Reviews page (View & New Review Submission)
app.get('/reviews', (req, res) => {
    const pageConfig = getPageConfig('reviews');
    if (!pageConfig || pageConfig.is_visible === 0) return sendPageDisabled(res);

    const reviews = db.prepare('SELECT * FROM reviews WHERE is_approved = 1 ORDER BY id DESC').all();

    res.render('client/reviews', {
        title: 'Customer Reviews - Sarab Restaurant',
        activePage: 'reviews',
        pageConfig,
        reviews,
        sent: req.query.sent === '1'
    });
});

app.post('/reviews', (req, res) => {
    const pageConfig = getPageConfig('reviews');
    if (!pageConfig || pageConfig.is_visible === 0) return sendPageDisabled(res);

    const { author_name, rating, comment } = req.body;

    // Walidacja: imie, tresc i ocena 1-5
    if (!filled(author_name) || !filled(comment) || !inRange(rating, 1, 5)) {
        return sendInvalid(res, 'Please enter your name, a review and a rating from 1 to 5.');
    }

    db.prepare(`
        INSERT INTO reviews (author_name, role_or_city, rating, comment, is_approved)
        VALUES (?, 'Verified Guest', ?, ?, 0)
    `).run(author_name, parseInt(rating), comment);

    res.redirect('/reviews?sent=1');
});

// 7. Contact page (View & Message Submission)
app.get('/contact', (req, res) => {
    const pageConfig = getPageConfig('contact');
    if (!pageConfig || pageConfig.is_visible === 0) return sendPageDisabled(res);

    const openingHours = db.prepare('SELECT * FROM opening_hours ORDER BY sort_order ASC').all();
    const info = getRestaurantInfo();

    res.render('client/contact', {
        title: 'Contact Us - Sarab Restaurant',
        activePage: 'contact',
        pageConfig,
        openingHours,
        info,
        sent: req.query.sent === '1'
    });
});

app.post('/contact', (req, res) => {
    const pageConfig = getPageConfig('contact');
    if (!pageConfig || pageConfig.is_visible === 0) return sendPageDisabled(res);
    const { name, email, phone, subject, message } = req.body;

    // Walidacja: imie, poprawny e-mail i tresc
    if (!filled(name) || !isEmail(email) || !filled(message)) {
        return sendInvalid(res, 'Please enter your name, a valid e-mail and a message.');
    }

    db.prepare(`
        INSERT INTO contact_messages (name, email, phone, subject, message)
        VALUES (?, ?, ?, ?, ?)
    `).run(name, email, phone || '', subject || 'General Inquiry', message);

    res.redirect('/contact?sent=1');
});

// Prosta strona bledu zamiast szczegolow technicznych
function sendError(res, code, title) {
    res.status(code).send(`<!DOCTYPE html><html lang="pl"><head><meta charset="UTF-8"><title>${title}</title>
        <link href="/css/bootstrap.min.css" rel="stylesheet"></head>
        <body class="bg-light d-flex align-items-center justify-content-center" style="min-height:100vh;">
            <div class="text-center p-5 bg-white rounded shadow-sm" style="max-width:480px;">
                <h2 class="mb-3">${title}</h2>
                <a href="/" class="btn btn-danger">Wróć na stronę główną</a>
            </div>
        </body></html>`);
}
app.use((req, res) => sendError(res, 404, 'Nie znaleziono strony'));
app.use((err, req, res, next) => {
    console.error(err);
    sendError(res, 500, 'Wystąpił błąd. Spróbuj ponownie później.');
});

// Start the server
app.listen(PORT, () => {
    console.log(`====================================================`);
    console.log(` Serwer dziala pod adresem: http://localhost:${PORT}`);
    console.log(` Strona restauracji (klient):`);
    console.log(`   - Home:        http://localhost:${PORT}/`);
    console.log(`   - Menu:        http://localhost:${PORT}/menu`);
    console.log(`   - Rezerwacje:  http://localhost:${PORT}/reservation`);
    console.log(` Panel administracyjny CMS (AdminLTE):`);
    console.log(`   - Logowanie:   http://localhost:${PORT}/admin/login`);
    console.log(`   - Pulpit CMS:  http://localhost:${PORT}/admin`);
    console.log(`====================================================`);
});
