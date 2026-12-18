const express = require('express');
const router = express.Router();
const db = require('../database/db');
const argon2 = require('argon2');
const { filled, sendInvalid } = require('../validate');

// Middleware: Sprawdzenie czy uzytkownik jest zalogowany
function requireAuth(req, res, next) {
    if (!req.session.user) {
        return res.redirect('/admin/login');
    }
    next();
}

// Middleware: Sprawdzenie czy uzytkownik ma role Wlasciciela (owner)
function requireOwner(req, res, next) {
    if (!req.session.user || req.session.user.role !== 'owner') {
        return res.status(403).send('Brak uprawnień. Ta sekcja jest dostępna tylko dla Właściciela.');
    }
    next();
}

// Helper do danych restauracji
function getRestaurantInfo() {
    const rows = db.prepare('SELECT key, value FROM restaurant_info').all();
    const info = {};
    rows.forEach(r => { info[r.key] = r.value; });
    return info;
}

// Zapis pol *_en z formularza (puste = brak tlumaczenia)
const enValue = (v) => (typeof v === 'string' && v.trim()) ? v : null;
function saveEn(table, keyCol, keyVal, body) {
    const fields = db.EN_COLUMNS[table].filter(f => (f + '_en') in body);
    if (!fields.length) return;
    db.prepare(`UPDATE ${table} SET ${fields.map(f => f + '_en = ?').join(', ')} WHERE ${keyCol} = ?`)
        .run(...fields.map(f => enValue(body[f + '_en'])), keyVal);
}
const INFO_EN_KEYS = ['about_history_label', 'about_history_title', 'about_history_desc', 'about_gallery_label',
    'about_gallery_title', 'menu_special_tag', 'chefs_careers_title', 'chefs_careers_desc', 'chefs_careers_btn'];
// Zapis tekstow *_en w restaurant_info
function saveInfoEn(body) {
    const upsert = db.prepare('INSERT OR REPLACE INTO restaurant_info (key, value) VALUES (?, ?)');
    INFO_EN_KEYS.filter(k => (k + '_en') in body).forEach(k => upsert.run(k + '_en', body[k + '_en'] || ''));
}

// ==========================================
// AUTORYZACJA (Logowanie i wylogowanie)
// ==========================================

// Strona logowania
router.get('/login', (req, res) => {
    if (req.session.user) {
        return res.redirect('/admin');
    }
    res.render('admin/login', { error: null });
});

// Obsluga logowania
router.post('/login', async (req, res) => {
    const { username, password } = req.body;
    const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);

    // Haslo sprawdzane z hashem Argon2id
    if (!user || !password || !(await argon2.verify(user.password, password).catch(() => false))) {
        return res.render('admin/login', { error: 'Nieprawidłowy login lub hasło.' });
    }

    // Nowe ID sesji po zalogowaniu
    req.session.regenerate(() => {
        req.session.user = {
            id: user.id,
            username: user.username,
            full_name: user.full_name,
            role: user.role
        };
        res.redirect('/admin');
    });
});

// Wylogowanie
router.get('/logout', (req, res) => {
    req.session.destroy(() => {
        res.redirect('/admin/login');
    });
});

// Wszystkie trasy ponizej wymagaja zalogowania
router.use(requireAuth);

// Udostepnienie listy podstron do bocznego menu panelu Wlasciciela
router.use((req, res, next) => {
    res.locals.adminPages = db.prepare('SELECT slug, nav_label, is_visible FROM site_pages ORDER BY sort_order ASC').all();
    next();
});

// ==========================================
// PULPIT GLOWNY (DASHBOARD)
// ==========================================

router.get('/', (req, res) => {
    const dishesCount = db.prepare('SELECT COUNT(*) as c FROM menu_items').get().c;
    const pendingReservations = db.prepare("SELECT COUNT(*) as c FROM reservations WHERE status = 'pending'").get().c;
    const dailyDish = db.prepare('SELECT name FROM menu_items WHERE is_dish_of_the_day = 1 LIMIT 1').get();
    const unreadMessages = db.prepare('SELECT COUNT(*) as c FROM contact_messages WHERE is_read = 0').get().c;

    const recentReservations = db.prepare('SELECT * FROM reservations ORDER BY id DESC LIMIT 5').all();
    const pendingReviews = db.prepare('SELECT * FROM reviews WHERE is_approved = 0 ORDER BY id DESC LIMIT 5').all();

    res.render('admin/dashboard', {
        stats: {
            dishesCount,
            pendingReservations,
            dailyDish,
            unreadMessages
        },
        recentReservations,
        pendingReviews
    });
});

// ==========================================
// KARTA MENU (Dla Pracownika i Wlasciciela)
// ==========================================

// Lista dan
router.get('/menu', (req, res) => {
    const dishes = db.prepare(`
        SELECT m.*, c.name as category_name
        FROM menu_items m
        JOIN categories c ON m.category_id = c.id
        ORDER BY m.is_dish_of_the_day DESC, m.id DESC
    `).all();

    res.render('admin/menu/index', {
        dishes,
        success: req.query.success || null
    });
});

// Formularz dodawania dania
router.get('/menu/new', (req, res) => {
    const categories = db.prepare('SELECT * FROM categories ORDER BY name ASC').all();
    res.render('admin/menu/form', { dish: null, categories });
});

// Zapis nowego dania
router.post('/menu/new', (req, res) => {
    const {
        name, category_id, price, old_price, badge,
        image, tags, calories, prep_time, short_desc, description, is_dish_of_the_day,
        name_en, short_desc_en, description_en, is_hidden
    } = req.body;

    // Walidacja: nazwa i cena >= 0
    if (!filled(name) || !filled(price) || !(Number(price) >= 0)) {
        return sendInvalid(res, 'Dish name and a correct price are required.');
    }

    const isDaily = is_dish_of_the_day === '1' ? 1 : 0;
    // Ukryte danie nie jest widoczne na stronie
    const isActive = is_hidden === '1' ? 0 : 1;

    if (isDaily === 1) {
        db.prepare('UPDATE menu_items SET is_dish_of_the_day = 0').run();
    }

    db.prepare(`
        INSERT INTO menu_items (
            name, category_id, price, old_price, badge,
            image, tags, calories, prep_time, short_desc, description, is_dish_of_the_day,
            name_en, short_desc_en, description_en, is_active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
        name,
        parseInt(category_id),
        parseFloat(price) || 0,
        old_price ? parseFloat(old_price) : null,
        badge || null,
        image || '/img/menu/1.jpg',
        tags || '',
        parseInt(calories) || 500,
        parseInt(prep_time) || 15,
        short_desc || '',
        description || '',
        isDaily,
        name_en || null,
        short_desc_en || null,
        description_en || null,
        isActive
    );

    res.redirect('/admin/menu');
});

// Formularz edycji dania
router.get('/menu/edit/:id', (req, res) => {
    const dish = db.prepare('SELECT * FROM menu_items WHERE id = ?').get(req.params.id);
    if (!dish) return res.redirect('/admin/menu');

    const categories = db.prepare('SELECT * FROM categories ORDER BY name ASC').all();
    res.render('admin/menu/form', { dish, categories });
});

// Zapis edycji dania
router.post('/menu/edit/:id', (req, res) => {
    const {
        name, category_id, price, old_price, badge,
        image, tags, calories, prep_time, short_desc, description, is_dish_of_the_day,
        name_en, short_desc_en, description_en, is_hidden
    } = req.body;

    // Walidacja: nazwa i cena >= 0
    if (!filled(name) || !filled(price) || !(Number(price) >= 0)) {
        return sendInvalid(res, 'Dish name and a correct price are required.');
    }

    const isDaily = is_dish_of_the_day === '1' ? 1 : 0;
    // Ukryte danie nie jest widoczne na stronie
    const isActive = is_hidden === '1' ? 0 : 1;

    if (isDaily === 1) {
        db.prepare('UPDATE menu_items SET is_dish_of_the_day = 0').run();
    }

    db.prepare(`
        UPDATE menu_items SET
            name = ?, category_id = ?, price = ?, old_price = ?, badge = ?,
            image = ?, tags = ?, calories = ?, prep_time = ?, short_desc = ?, description = ?, is_dish_of_the_day = ?,
            name_en = ?, short_desc_en = ?, description_en = ?, is_active = ?
        WHERE id = ?
    `).run(
        name,
        parseInt(category_id),
        parseFloat(price) || 0,
        old_price ? parseFloat(old_price) : null,
        badge || null,
        image || '/img/menu/1.jpg',
        tags || '',
        parseInt(calories) || 500,
        parseInt(prep_time) || 15,
        short_desc || '',
        description || '',
        isDaily,
        name_en || null,
        short_desc_en || null,
        description_en || null,
        isActive,
        req.params.id
    );

    res.redirect('/admin/menu');
});

// Szybkie przelaczenie Dania Dnia
router.post('/menu/toggle-daily/:id', (req, res) => {
    const dish = db.prepare('SELECT is_dish_of_the_day FROM menu_items WHERE id = ?').get(req.params.id);
    if (dish) {
        if (dish.is_dish_of_the_day === 1) {
            db.prepare('UPDATE menu_items SET is_dish_of_the_day = 0 WHERE id = ?').run(req.params.id);
        } else {
            db.prepare('UPDATE menu_items SET is_dish_of_the_day = 0').run();
            db.prepare('UPDATE menu_items SET is_dish_of_the_day = 1 WHERE id = ?').run(req.params.id);
        }
    }
    res.redirect('/admin/menu');
});

// Usuniecie dania
router.post('/menu/delete/:id', (req, res) => {
    db.prepare('DELETE FROM menu_items WHERE id = ?').run(req.params.id);
    res.redirect('/admin/menu');
});

// ==========================================
// REZERWACJE STOLIKOW
// ==========================================

router.get('/reservations', (req, res) => {
    // Imie i nazwisko osoby, ktora obsluzyla rezerwacje
    const reservations = db.prepare(`
        SELECT r.*, u.full_name AS handled_by_name
        FROM reservations r LEFT JOIN users u ON u.id = r.handled_by
        ORDER BY r.reservation_date DESC, r.id DESC
    `).all();
    res.render('admin/reservations', { reservations });
});

// Dozwolone zmiany statusu rezerwacji
const NEXT_STATUS = { pending: ['confirmed', 'cancelled'], confirmed: ['completed'] };

router.post('/reservations/status/:id', (req, res) => {
    const { status } = req.body;
    const r = db.prepare('SELECT status FROM reservations WHERE id = ?').get(req.params.id);
    if (r && (NEXT_STATUS[r.status] || []).includes(status)) {
        db.prepare('UPDATE reservations SET status = ?, handled_by = ? WHERE id = ?').run(status, req.session.user.id, req.params.id);
    }
    res.redirect('/admin/reservations');
});

// ==========================================
// GODZINY OTWARCIA
// ==========================================

router.get('/hours', (req, res) => {
    const openingHours = db.prepare('SELECT * FROM opening_hours ORDER BY sort_order ASC').all();
    res.render('admin/hours', { openingHours, success: req.query.success ? 'Zaktualizowano godziny otwarcia.' : null });
});

router.post('/hours/update', (req, res) => {
    // Pola id[] i hours[] przychodza jako id i hours
    const ids = req.body.id ?? req.body['id[]'] ?? [];
    const hours = req.body.hours ?? req.body['hours[]'] ?? [];

    const idList = Array.isArray(ids) ? ids : [ids];
    const hourList = Array.isArray(hours) ? hours : [hours];

    const updateStmt = db.prepare('UPDATE opening_hours SET hours = ?, is_closed = ? WHERE id = ?');

    for (let i = 0; i < idList.length; i++) {
        const id = idList[i];
        const hVal = hourList[i];
        const isClosed = req.body[`is_closed_${id}`] ? 1 : 0;
        updateStmt.run(hVal, isClosed, id);
    }

    res.redirect('/admin/hours?success=1');
});

// ==========================================
// WIADOMOSCI OD KLIENTOW
// ==========================================

router.get('/messages', (req, res) => {
    // Imie i nazwisko osoby, ktora przeczytala wiadomosc
    const messages = db.prepare(`
        SELECT m.*, u.full_name AS read_by_name
        FROM contact_messages m LEFT JOIN users u ON u.id = m.read_by
        ORDER BY m.is_read ASC, m.id DESC
    `).all();
    res.render('admin/messages', { messages });
});

router.post('/messages/read/:id', (req, res) => {
    db.prepare('UPDATE contact_messages SET is_read = 1, read_by = ? WHERE id = ?').run(req.session.user.id, req.params.id);
    res.redirect('/admin/messages');
});

router.post('/messages/delete/:id', (req, res) => {
    db.prepare('DELETE FROM contact_messages WHERE id = ?').run(req.params.id);
    res.redirect('/admin/messages');
});

// ==========================================
// MODULY TYLKO DLA WLASCICIELA (OWNER)
// ==========================================

// Moderacja opinii
router.get('/reviews', requireOwner, (req, res) => {
    // Imie i nazwisko osoby, ktora zatwierdzila opinie
    const reviews = db.prepare(`
        SELECT rv.*, u.full_name AS approved_by_name
        FROM reviews rv LEFT JOIN users u ON u.id = rv.approved_by
        ORDER BY rv.is_approved ASC, rv.id DESC
    `).all();
    res.render('admin/reviews', { reviews });
});

router.post('/reviews/approve/:id', requireOwner, (req, res) => {
    db.prepare('UPDATE reviews SET is_approved = 1, approved_by = ? WHERE id = ?').run(req.session.user.id, req.params.id);
    res.redirect('/admin/reviews');
});

router.post('/reviews/delete/:id', requireOwner, (req, res) => {
    db.prepare('DELETE FROM reviews WHERE id = ?').run(req.params.id);
    res.redirect('/admin/reviews');
});

// Szefowie kuchni
router.get('/chefs', requireOwner, (req, res) => {
    const chefs = db.prepare('SELECT * FROM chefs ORDER BY id ASC').all();
    // ?edit=id wypelnia formularz danymi kucharza
    const editChef = chefs.find(c => String(c.id) === req.query.edit);
    res.render('admin/chefs', { chefs, editChef });
});

router.post('/chefs/new', requireOwner, (req, res) => {
    const { name, role, experience, image, bio } = req.body;
    // Walidacja: wymagane pola kucharza
    if (!filled(name) || !filled(role) || !filled(experience)) {
        return sendInvalid(res, 'Name, role and experience are required.');
    }
    const result = db.prepare('INSERT INTO chefs (name, role, experience, image, bio) VALUES (?, ?, ?, ?, ?)').run(
        name, role, experience, image || '/img/chefs/1.jpg', bio || ''
    );
    saveEn('chefs', 'id', result.lastInsertRowid, req.body);
    res.redirect('/admin/chefs');
});

// Zapis edycji kucharza
router.post('/chefs/edit/:id', requireOwner, (req, res) => {
    const { name, role, experience, image, bio } = req.body;
    // Walidacja: wymagane pola kucharza
    if (!filled(name) || !filled(role) || !filled(experience)) {
        return sendInvalid(res, 'Name, role and experience are required.');
    }
    db.prepare('UPDATE chefs SET name = ?, role = ?, experience = ?, image = ?, bio = ? WHERE id = ?').run(
        name, role, experience, image || '/img/chefs/1.jpg', bio || '', req.params.id
    );
    saveEn('chefs', 'id', req.params.id, req.body);
    res.redirect('/admin/chefs');
});

router.post('/chefs/delete/:id', requireOwner, (req, res) => {
    db.prepare('DELETE FROM chefs WHERE id = ?').run(req.params.id);
    res.redirect('/admin/chefs');
});

// Dane lokalu
router.get('/settings', requireOwner, (req, res) => {
    const info = getRestaurantInfo();
    res.render('admin/settings', { info, success: req.query.success ? 'Zaktualizowano dane restauracji.' : null });
});

router.post('/settings', requireOwner, (req, res) => {
    const { restaurant_name, phone, email, address, delivery_tag } = req.body;
    const upsert = db.prepare('INSERT OR REPLACE INTO restaurant_info (key, value) VALUES (?, ?)');
    if (restaurant_name) upsert.run('restaurant_name', restaurant_name);
    if (phone) upsert.run('phone', phone);
    if (email) upsert.run('email', email);
    if (address) upsert.run('address', address);
    if (delivery_tag) upsert.run('delivery_tag', delivery_tag);
    res.redirect('/admin/settings?success=1');
});

// Zarzadzanie uzytkownikami
router.get('/users', requireOwner, (req, res) => {
    const users = db.prepare('SELECT id, username, full_name, role, created_at FROM users ORDER BY id ASC').all();
    res.render('admin/users', { users, error: req.query.error || null });
});

router.post('/users/new', requireOwner, async (req, res) => {
    const { username, password, full_name, role } = req.body;
    // Walidacja: wszystkie pola i znana rola
    if (!filled(username) || !filled(password) || !filled(full_name) || !['owner', 'employee'].includes(role)) {
        return res.redirect('/admin/users?error=' + encodeURIComponent('Uzupełnij wszystkie pola i wybierz rolę.'));
    }
    // Zapis hasla jako hash Argon2id
    const hash = await argon2.hash(password || '', { type: argon2.argon2id });
    try {
        db.prepare('INSERT INTO users (username, password, full_name, role) VALUES (?, ?, ?, ?)').run(
            username, hash, full_name, role
        );
        res.redirect('/admin/users');
    } catch (e) {
        res.redirect('/admin/users?error=' + encodeURIComponent('Użytkownik o takim loginie już istnieje.'));
    }
});

router.post('/users/delete/:id', requireOwner, (req, res) => {
    if (parseInt(req.params.id) === req.session.user.id) {
        return res.redirect('/admin/users?error=' + encodeURIComponent('Nie możesz usunąć własnego konta.'));
    }
    db.prepare('DELETE FROM users WHERE id = ?').run(req.params.id);
    res.redirect('/admin/users');
});

// ==========================================
// EDYCJA PODSTRON I NAWIGACJI (Tylko Wlasciciel)
// ==========================================

// Zmiana kolejnosci zakladek przez Drag & Drop w menu bocznym
router.post('/pages/reorder', requireOwner, (req, res) => {
    const order = Array.isArray(req.body.order) ? req.body.order : [];
    const updateOrder = db.prepare('UPDATE site_pages SET sort_order = ? WHERE slug = ?');
    const tx = db.transaction((slugs) => {
        slugs.forEach((slug, idx) => {
            updateOrder.run(idx + 1, slug);
        });
    });
    tx(order);
    res.json({ ok: true });
});

// Szybkie przelaczanie widocznosci zakladki z poziomu menu bocznego
router.post('/pages/:slug/toggle', requireOwner, (req, res) => {
    const page = db.prepare('SELECT is_visible FROM site_pages WHERE slug = ?').get(req.params.slug);
    if (!page) {
        return res.status(404).json({ ok: false });
    }
    const nextVal = page.is_visible === 1 ? 0 : 1;
    db.prepare('UPDATE site_pages SET is_visible = ?, updated_at = CURRENT_TIMESTAMP WHERE slug = ?').run(nextVal, req.params.slug);
    res.json({ ok: true, is_visible: nextVal });
});

router.get('/pages/:slug', requireOwner, (req, res) => {
    const page = db.prepare('SELECT * FROM site_pages WHERE slug = ?').get(req.params.slug);
    if (!page) {
        return res.status(404).send('Nie znaleziono podstrony.');
    }

    const extra = { info: getRestaurantInfo() };
    if (req.params.slug === 'about') {
        extra.aboutFeatures = db.prepare('SELECT * FROM about_features ORDER BY sort_order ASC, id ASC').all();
        extra.aboutTimeline = db.prepare('SELECT * FROM about_timeline ORDER BY year ASC, id ASC').all();
        extra.aboutGallery = db.prepare('SELECT * FROM about_gallery ORDER BY sort_order ASC, id ASC').all();
    } else if (req.params.slug === 'menu') {
        extra.dishOfTheDay = db.prepare('SELECT * FROM menu_items WHERE is_dish_of_the_day = 1 AND is_active = 1 LIMIT 1').get()
            || db.prepare('SELECT * FROM menu_items WHERE is_active = 1 ORDER BY id ASC LIMIT 1').get()
            || null;
    } else if (req.params.slug === 'chefs') {
        extra.allChefs = db.prepare('SELECT * FROM chefs ORDER BY id ASC').all();
    }

    res.render('admin/pages/edit', {
        page,
        ...extra,
        success: req.query.success ? 'Zapisano zmiany podstrony.' : null
    });
});

// Zapis samego banera i nazwy zakladki (dla about i menu)
router.post('/pages/:slug/banner', requireOwner, (req, res) => {
    const { nav_label, banner_title, banner_subtitle } = req.body;
    db.prepare(`
        UPDATE site_pages SET
            nav_label = ?,
            banner_title = ?,
            banner_subtitle = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE slug = ?
    `).run(nav_label || req.params.slug, banner_title || '', banner_subtitle || '', req.params.slug);
    saveEn('site_pages', 'slug', req.params.slug, req.body);
    res.redirect(`/admin/pages/${req.params.slug}?success=1`);
});

router.post('/pages/:slug', requireOwner, (req, res) => {
    const {
        nav_label,
        banner_title,
        banner_subtitle,
        section_label,
        section_title,
        section_description
    } = req.body;

    db.prepare(`
        UPDATE site_pages SET
            nav_label = ?,
            banner_title = ?,
            banner_subtitle = ?,
            section_label = ?,
            section_title = ?,
            section_description = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE slug = ?
    `).run(
        nav_label || req.params.slug,
        banner_title || '',
        banner_subtitle || '',
        section_label || '',
        section_title || '',
        section_description || '',
        req.params.slug
    );
    saveEn('site_pages', 'slug', req.params.slug, req.body);

    res.redirect(`/admin/pages/${req.params.slug}?success=1`);
});

// ==========================================
// SEKCJE PODSTRONY ABOUT (Tylko Wlasciciel)
// ==========================================

// Kafelek: Sekcja Our Story (toggle + tresci + 3 wyrozniki)
router.post('/about/intro', requireOwner, (req, res) => {
    const upsert = db.prepare('INSERT OR REPLACE INTO restaurant_info (key, value) VALUES (?, ?)');
    upsert.run('about_show_intro', req.body.about_show_intro ? '1' : '0');

    db.prepare(`
        UPDATE site_pages SET
            section_label = ?,
            section_title = ?,
            section_description = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE slug = 'about'
    `).run(req.body.section_label || '', req.body.section_title || '', req.body.section_description || '');
    saveEn('site_pages', 'slug', 'about', req.body);

    const toArr = (val) => Array.isArray(val) ? val : (val !== undefined && val !== null ? [val] : []);
    const ids = toArr(req.body.id ?? req.body['id[]']);
    const titles = toArr(req.body.title ?? req.body['title[]']);
    const descs = toArr(req.body.description ?? req.body['description[]']);
    const icons = toArr(req.body.icon_class ?? req.body['icon_class[]']);
    const colors = toArr(req.body.color_class ?? req.body['color_class[]']);

    const stmt = db.prepare('UPDATE about_features SET title = ?, description = ?, icon_class = ?, color_class = ? WHERE id = ?');
    for (let i = 0; i < ids.length; i++) {
        stmt.run(titles[i] || '', descs[i] || '', icons[i] || 'fas fa-leaf', colors[i] || 'r', ids[i]);
    }
    // Wersje angielskie wyroznikow
    const titlesEn = toArr(req.body.title_en ?? req.body['title_en[]']);
    const descsEn = toArr(req.body.description_en ?? req.body['description_en[]']);
    for (let i = 0; i < ids.length; i++) {
        saveEn('about_features', 'id', ids[i], { title_en: titlesEn[i], description_en: descsEn[i] });
    }
    res.redirect('/admin/pages/about?success=1');
});

// Kafelek: Sekcja Timeline / History (toggle + naglowki)
router.post('/about/history', requireOwner, (req, res) => {
    const upsert = db.prepare('INSERT OR REPLACE INTO restaurant_info (key, value) VALUES (?, ?)');
    upsert.run('about_show_history', req.body.about_show_history ? '1' : '0');
    upsert.run('about_history_label', req.body.about_history_label || 'Our Journey');
    upsert.run('about_history_title', req.body.about_history_title || 'A History of Restaurant');
    upsert.run('about_history_desc', req.body.about_history_desc || '');
    saveInfoEn(req.body);
    res.redirect('/admin/pages/about?success=1');
});

// Kafelek: Sekcja Galeria (toggle + naglowki)
router.post('/about/gallery-settings', requireOwner, (req, res) => {
    const upsert = db.prepare('INSERT OR REPLACE INTO restaurant_info (key, value) VALUES (?, ?)');
    upsert.run('about_show_gallery', req.body.about_show_gallery ? '1' : '0');
    upsert.run('about_gallery_label', req.body.about_gallery_label || 'Food Showcase');
    upsert.run('about_gallery_title', req.body.about_gallery_title || "Let's See Our Fast Food");
    saveInfoEn(req.body);
    res.redirect('/admin/pages/about?success=1');
});

// ==========================================
// SEKCJE PODSTRONY MENU (Tylko Wlasciciel)
// ==========================================

// Kafelek: Sekcja Karty Dan (toggle + podtytul + tytul)
router.post('/menu/grid', requireOwner, (req, res) => {
    const upsert = db.prepare('INSERT OR REPLACE INTO restaurant_info (key, value) VALUES (?, ?)');
    upsert.run('menu_show_grid', req.body.menu_show_grid ? '1' : '0');
    db.prepare(`
        UPDATE site_pages SET
            section_label = ?,
            section_title = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE slug = 'menu'
    `).run(req.body.section_label || "What's Cooking", req.body.section_title || 'Our Delicious Menu');
    saveEn('site_pages', 'slug', 'menu', req.body);
    res.redirect('/admin/pages/menu?success=1');
});

// Kafelek: Sekcja Danie Dnia (toggle + etykieta; dane pobierane automatycznie z bazy)
router.post('/menu/special', requireOwner, (req, res) => {
    const upsert = db.prepare('INSERT OR REPLACE INTO restaurant_info (key, value) VALUES (?, ?)');
    upsert.run('menu_show_special', req.body.menu_show_special ? '1' : '0');
    upsert.run('menu_special_tag', req.body.menu_special_tag || 'Danie Dnia');
    saveInfoEn(req.body);
    res.redirect('/admin/pages/menu?success=1');
});

// ==========================================
// SEKCJE PODSTRONY CHEFS (Tylko Wlasciciel)
// ==========================================

// Kafelek: Sekcja Zespol Kucharzy (toggle + naglowki + wybor max 4 szefow)
router.post('/chefs/grid', requireOwner, (req, res) => {
    const upsert = db.prepare('INSERT OR REPLACE INTO restaurant_info (key, value) VALUES (?, ?)');
    upsert.run('chefs_show_grid', req.body.chefs_show_grid ? '1' : '0');

    const rawSelected = req.body.selected_chefs ?? req.body['selected_chefs[]'];
    const selectedArr = Array.isArray(rawSelected) ? rawSelected : (rawSelected ? [rawSelected] : []);
    const limited = selectedArr.map(id => parseInt(id, 10)).filter(id => !isNaN(id)).slice(0, 4);
    // Zaznaczeni kucharze sa prezentowani w portalu
    db.prepare(`UPDATE chefs SET is_featured = CASE WHEN id IN (${limited.map(() => '?').join(',')}) THEN 1 ELSE 0 END`).run(...limited);

    db.prepare(`
        UPDATE site_pages SET
            section_label = ?,
            section_title = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE slug = 'chefs'
    `).run(req.body.section_label || 'The Culinary Team', req.body.section_title || 'Meet Our Expert Chefs');
    saveEn('site_pages', 'slug', 'chefs', req.body);

    res.redirect('/admin/pages/chefs?success=1');
});

// Kafelek: Sekcja Passionate About Cooking? (toggle + tresci)
router.post('/chefs/careers', requireOwner, (req, res) => {
    const upsert = db.prepare('INSERT OR REPLACE INTO restaurant_info (key, value) VALUES (?, ?)');
    upsert.run('chefs_show_careers', req.body.chefs_show_careers ? '1' : '0');
    upsert.run('chefs_careers_title', req.body.chefs_careers_title || 'Passionate About Cooking?');
    upsert.run('chefs_careers_desc', req.body.chefs_careers_desc || '');
    upsert.run('chefs_careers_btn', req.body.chefs_careers_btn || 'Contact Careers');
    saveInfoEn(req.body);
    res.redirect('/admin/pages/chefs?success=1');
});

router.post('/about/timeline/new', requireOwner, (req, res) => {
    const { year, title, description } = req.body;
    if (year && title) {
        const result = db.prepare('INSERT INTO about_timeline (year, title, description) VALUES (?, ?, ?)').run(
            parseInt(year) || 2026, title, description || ''
        );
        saveEn('about_timeline', 'id', result.lastInsertRowid, req.body);
    }
    res.redirect('/admin/pages/about?success=1');
});

router.post('/about/timeline/update/:id', requireOwner, (req, res) => {
    const { year, title, description } = req.body;
    db.prepare('UPDATE about_timeline SET year = ?, title = ?, description = ? WHERE id = ?').run(
        parseInt(year) || 2026, title || '', description || '', req.params.id
    );
    saveEn('about_timeline', 'id', req.params.id, req.body);
    res.redirect('/admin/pages/about?success=1');
});

router.post('/about/timeline/delete/:id', requireOwner, (req, res) => {
    db.prepare('DELETE FROM about_timeline WHERE id = ?').run(req.params.id);
    res.redirect('/admin/pages/about?success=1');
});

router.post('/about/gallery/new', requireOwner, (req, res) => {
    const { image, title, description } = req.body;
    if (image && title) {
        const result = db.prepare('INSERT INTO about_gallery (image, title, description) VALUES (?, ?, ?)').run(
            image, title, description || ''
        );
        saveEn('about_gallery', 'id', result.lastInsertRowid, req.body);
    }
    res.redirect('/admin/pages/about?success=1');
});

router.post('/about/gallery/update/:id', requireOwner, (req, res) => {
    const { image, title, description } = req.body;
    db.prepare('UPDATE about_gallery SET image = ?, title = ?, description = ? WHERE id = ?').run(
        image || '/img/portfolio/work1.jpg', title || '', description || '', req.params.id
    );
    saveEn('about_gallery', 'id', req.params.id, req.body);
    res.redirect('/admin/pages/about?success=1');
});

router.post('/about/gallery/delete/:id', requireOwner, (req, res) => {
    db.prepare('DELETE FROM about_gallery WHERE id = ?').run(req.params.id);
    res.redirect('/admin/pages/about?success=1');
});

module.exports = router;
