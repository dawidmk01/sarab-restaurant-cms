const db = require('./db');
const argon2 = require('argon2');

console.log('Inicjalizacja bazy danych SQLite...');

// 1. Tworzenie tabel
db.exec(`
    -- Tabela uzytkownikow systemu CMS (Role: owner, employee)
    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL,
        full_name TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('owner', 'employee')),
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- Tabela kategorii menu
    CREATE TABLE IF NOT EXISTS categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        slug TEXT NOT NULL UNIQUE,
        item_count_label TEXT DEFAULT '0 items',
        image TEXT
    );

    -- Tabela dan w karcie menu
    CREATE TABLE IF NOT EXISTS menu_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        category_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        description TEXT,
        short_desc TEXT,
        name_en TEXT,
        description_en TEXT,
        short_desc_en TEXT,
        price REAL NOT NULL,
        old_price REAL,
        image TEXT NOT NULL,
        badge TEXT,
        badge_type TEXT,
        rating REAL DEFAULT 5.0,
        reviews_count INTEGER DEFAULT 0,
        calories INTEGER,
        prep_time INTEGER,
        tags TEXT,
        is_dish_of_the_day INTEGER DEFAULT 0,
        is_active INTEGER DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE
    );

    -- Tabela rezerwacji stolikow
    CREATE TABLE IF NOT EXISTS reservations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        full_name TEXT NOT NULL,
        phone TEXT NOT NULL,
        email TEXT NOT NULL,
        guests INTEGER NOT NULL,
        reservation_date TEXT NOT NULL,
        reservation_time TEXT NOT NULL,
        special_requests TEXT,
        status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'confirmed', 'cancelled', 'completed')),
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- Tabela opinii i ocen klientow
    CREATE TABLE IF NOT EXISTS reviews (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        author_name TEXT NOT NULL,
        role_or_city TEXT DEFAULT 'Verified Guest',
        rating INTEGER NOT NULL CHECK(rating >= 1 AND rating <= 5),
        comment TEXT NOT NULL,
        avatar TEXT DEFAULT '/img/testimonial/1.jpg',
        is_approved INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- Tabela zespolu szefow kuchni
    CREATE TABLE IF NOT EXISTS chefs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        role TEXT NOT NULL,
        experience TEXT,
        image TEXT NOT NULL,
        bio TEXT,
        facebook_url TEXT DEFAULT '#',
        instagram_url TEXT DEFAULT '#',
        twitter_url TEXT DEFAULT '#'
    );

    -- Tabela godzin otwarcia
    CREATE TABLE IF NOT EXISTS opening_hours (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        day_range TEXT NOT NULL,
        hours TEXT NOT NULL,
        is_closed INTEGER DEFAULT 0,
        sort_order INTEGER DEFAULT 0
    );

    -- Tabela wiadomosci kontaktowych
    CREATE TABLE IF NOT EXISTS contact_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        phone TEXT,
        subject TEXT,
        message TEXT NOT NULL,
        is_read INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- Tabela danych restauracji (informacje ogolne)
    CREATE TABLE IF NOT EXISTS restaurant_info (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );

    -- Tabela podstron portalu klienta (widocznosc i tresci edytowane przez Wlasciciela)
    CREATE TABLE IF NOT EXISTS site_pages (
        slug TEXT PRIMARY KEY,
        nav_label TEXT NOT NULL,
        is_visible INTEGER DEFAULT 1,
        sort_order INTEGER DEFAULT 0,
        show_banner INTEGER DEFAULT 1,
        layout_style TEXT DEFAULT 'standard',
        banner_title TEXT,
        banner_subtitle TEXT,
        section_label TEXT,
        section_title TEXT,
        section_description TEXT,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- Sekcja About: elementy wyrozniajace (3 kafelki z ikonami)
    CREATE TABLE IF NOT EXISTS about_features (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        icon_class TEXT NOT NULL DEFAULT 'fas fa-leaf',
        color_class TEXT NOT NULL DEFAULT 'r',
        sort_order INTEGER DEFAULT 0
    );

    -- Sekcja About: linia czasu (History)
    CREATE TABLE IF NOT EXISTS about_timeline (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        year INTEGER NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL
    );

    -- Sekcja About: galeria (Food Showcase)
    CREATE TABLE IF NOT EXISTS about_gallery (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        image TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        sort_order INTEGER DEFAULT 0
    );
`);
// Kolumny z wersja angielska
db.addEnColumns();


console.log('Tabele zostaly utworzone pomyslnie.');

// 2. Wypelnianie danymi poczatkowymi (Seed)

// Uzytkownicy
const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get().count;
if (userCount === 0) {
    const insertUser = db.prepare('INSERT INTO users (username, password, full_name, role) VALUES (?, ?, ?, ?)');
    insertUser.run('admin', 'admin123', 'Właściciel Jan Kowalski', 'owner');
    insertUser.run('pracownik', 'pracownik123', 'Pracownik Anna Nowak', 'employee');
    console.log('-> Dodano domyślnych użytkowników (admin / pracownik)');
}

// Kategorie
const catCount = db.prepare('SELECT COUNT(*) as count FROM categories').get().count;
if (catCount === 0) {
    const insertCat = db.prepare('INSERT INTO categories (name, slug, item_count_label, image) VALUES (?, ?, ?, ?)');
    insertCat.run('Burgers', 'burgers', '24 items', '/img/category/2.jpg');
    insertCat.run('Pizza', 'pizza', '18 items', '/img/category/3.jpg');
    insertCat.run('Fried Chicken', 'chicken', '15 items', '/img/category/4.jpg');
    insertCat.run('Wraps', 'wraps', '12 items', '/img/category/5.jpg');
    insertCat.run('Desserts', 'desserts', '20 items', '/img/category/6.jpg');
    insertCat.run('Pasta', 'pasta', '14 items', '/img/category/1.jpg');
    console.log('-> Dodano kategorie dań');
}

// Dania (Menu Items)
const menuCount = db.prepare('SELECT COUNT(*) as count FROM menu_items').get().count;
if (menuCount === 0) {
    const getCatId = (slug) => db.prepare('SELECT id FROM categories WHERE slug = ?').get(slug).id;

    const insertDish = db.prepare(`
        INSERT INTO menu_items (
            category_id, name, description, short_desc, price, old_price,
            image, badge, badge_type, rating, reviews_count, calories, prep_time, tags, is_dish_of_the_day,
            name_en, description_en, short_desc_en
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertDish.run(
        getCatId('burgers'),
        'Klasyczny Smash Burger',
        'Podwójny rozgnieciony kotlet, ser cheddar, karmelizowana cebula, domowe pikle i nasz legendarny sos. Przygotowywany na zamówienie w opiekanej bułce brioche.',
        'Podwójny kotlet, cheddar, karmelizowana cebula, pikle i sos specjalny',
        14.99, 18.99,
        '/img/menu/1.jpg', 'Hot', 'hot', 4.9, 128, 620, 12, 'Spicy,Bestseller,Beef', 1,
        'Classic Smash Burger', 'Double smashed patty, cheddar cheese, caramelized onions, house pickles and our legendary special sauce. Made fresh to order on a toasted brioche bun.', 'Double smashed patty, cheddar, caramelized onions, pickles & special sauce'
    );

    insertDish.run(
        getCatId('pizza'),
        'Margherita Royale',
        'Pomidory San Marzano, świeża mozzarella z mleka bawolego, aromatyczna bazylia i włoska oliwa truflowa na ręcznie formowanym cieście na zakwasie.',
        'Pomidory San Marzano, mozzarella bawola, bazylia i oliwa truflowa na zakwasie',
        19.99, 24.99,
        '/img/menu/2.jpg', 'New', 'new', 4.8, 95, 480, 18, 'Vegetarian,New,Italian', 0,
        'Margherita Royale', 'San Marzano tomatoes, fresh buffalo mozzarella, fragrant basil leaves, drizzled with Italian truffle oil on a hand-stretched sourdough base.', 'San Marzano tomatoes, buffalo mozzarella, basil & truffle oil on sourdough'
    );

    insertDish.run(
        getCatId('chicken'),
        'Ostry kurczak Nashville',
        'Wyjątkowo chrupiący smażony kurczak w naszej ognistej mieszance przypraw Nashville, podany z miodem i domowymi piklami w opiekanej bułce brioche.',
        'Chrupiący kurczak w ognistych przyprawach Nashville z miodem',
        12.99, 16.99,
        '/img/menu/3.jpg', 'Best Seller', '', 5.0, 210, 710, 15, 'Spicy,Bestseller,Crispy', 0,
        'Nashville Hot Chicken', 'Extra-crispy fried chicken tossed in our signature fiery Nashville spice blend, served with honey drizzle and house pickles on a toasted brioche bun.', 'Crispy fried chicken in fiery Nashville spice blend with honey drizzle'
    );

    insertDish.run(
        getCatId('wraps'),
        'Wrap fajita',
        'Grillowane paski kurczaka, smażona papryka i cebula, kwaśna śmietana, świeże guacamole i salsa w ciepłej tortilli pszennej z roztopionym cheddarem.',
        'Grillowany kurczak, papryka, kwaśna śmietana i guacamole w ciepłej tortilli',
        10.99, null,
        '/img/menu/4.jpg', null, null, 4.5, 74, 520, 10, 'Grilled,Fresh,Mexican', 0,
        'Loaded Fajita Wrap', 'Grilled chicken strips, sautéed bell peppers and onions, sour cream, fresh guacamole and salsa wrapped in a warm flour tortilla with melted cheddar.', 'Grilled chicken, peppers, sour cream & guacamole in a warm tortilla'
    );

    insertDish.run(
        getCatId('desserts'),
        'Lava cake z Nutellą',
        'Ciepłe ciastko czekoladowe z płynnym środkiem z Nutelli, podane z lodami waniliowymi z Madagaskaru, solonym karmelem i świeżymi owocami.',
        'Ciepłe ciastko czekoladowe z Nutellą, lody waniliowe i karmel',
        8.99, 11.99,
        '/img/menu/5.jpg', 'New', 'new', 4.9, 56, 390, 8, 'Sweet,New,Chocolate', 0,
        'Nutella Lava Cake', 'Warm molten chocolate cake with a gooey Nutella center, served alongside Madagascar vanilla bean ice cream with salted caramel drizzle and fresh berries.', 'Molten chocolate cake with Nutella center, vanilla ice cream & caramel'
    );

    insertDish.run(
        getCatId('pasta'),
        'Makaron z grzybami i truflą',
        'Tagliatelle al dente z mieszanką leśnych grzybów, świeżo startą czarną truflą, dojrzewającym parmezanem, tymiankiem i odrobiną śmietany na maśle czosnkowym.',
        'Tagliatelle al dente, leśne grzyby, czarna trufla, parmezan i tymianek',
        16.99, null,
        '/img/menu/6.jpg', "Chef's Pick", 'hot', 4.9, 88, 560, 20, "Vegetarian,Chef's Pick,Italian", 0,
        'Truffle Mushroom Pasta', 'Al dente tagliatelle tossed with mixed wild mushrooms, freshly shaved black truffle, aged parmesan, fresh thyme and a touch of cream in garlic butter.', 'Al dente tagliatelle, wild mushrooms, black truffle, parmesan & thyme'
    );

    console.log('-> Dodano przykładowe dania');
}

// Szefowie kuchni
const chefCount = db.prepare('SELECT COUNT(*) as count FROM chefs').get().count;
if (chefCount === 0) {
    const insertChef = db.prepare('INSERT INTO chefs (name, role, experience, image, bio, is_featured) VALUES (?, ?, ?, ?, ?, 1)');
    insertChef.run('Marcus Aurelius', 'Executive Chef', '15 years experience', '/img/chefs/1.jpg', 'Specialist in culinary innovation and fast casual dining.');
    insertChef.run('Sofia Loren', 'Pastry Master', '11 years experience', '/img/chefs/2.jpg', 'Award-winning dessert artisan crafted in European patisseries.');
    insertChef.run('Daniel Craig', 'Grill Specialist', '13 years experience', '/img/chefs/3.jpg', 'Master of the flame, flame-broiled burgers and ribs.');
    insertChef.run('William Latnum', 'Pizza Artisan', '9 years experience', '/img/chefs/4.jpg', 'Trained in Naples with passion for slow-fermented dough.');
    console.log('-> Dodano szefów kuchni');
}

// Godziny otwarcia
const hoursCount = db.prepare('SELECT COUNT(*) as count FROM opening_hours').get().count;
if (hoursCount === 0) {
    const insertHours = db.prepare('INSERT INTO opening_hours (day_range, hours, is_closed, sort_order) VALUES (?, ?, ?, ?)');
    insertHours.run('Monday - Tuesday', 'Closed', 1, 1);
    insertHours.run('Wednesday - Thursday', '09:00 AM - 10:00 PM', 0, 2);
    insertHours.run('Friday', '09:00 AM - 11:00 PM', 0, 3);
    insertHours.run('Saturday', '10:00 AM - 11:30 PM', 0, 4);
    insertHours.run('Sunday', '11:00 AM - 09:00 PM', 0, 5);
    console.log('-> Dodano godziny otwarcia');
}

// Opinie klientow
const revCount = db.prepare('SELECT COUNT(*) as count FROM reviews').get().count;
if (revCount === 0) {
    const insertRev = db.prepare('INSERT INTO reviews (author_name, role_or_city, rating, comment, avatar, is_approved) VALUES (?, ?, ?, ?, ?, ?)');
    insertRev.run('Sarah Jenkins', 'Food Critic, NYC', 5, 'The smash burgers here redefined fast casual dining for me. The brioche bun is perfection.', '/img/testimonial/1.jpg', 1);
    insertRev.run('Michael Chen', 'Verified Customer', 5, 'Best Nashville hot chicken in the city! Friendly staff and lightning-fast table service.', '/img/testimonial/2.jpg', 1);
    insertRev.run('Emma Watson', 'Local Guide', 5, 'Unbelievable pizza crust. It has that authentic Neapolitan leopard-spotting and aroma.', '/img/testimonial/3.jpg', 1);
    console.log('-> Dodano zatwierdzone opinie');
}

// Informacje o restauracji
const infoCount = db.prepare('SELECT COUNT(*) as count FROM restaurant_info').get().count;
if (infoCount === 0) {
    const insertInfo = db.prepare('INSERT INTO restaurant_info (key, value) VALUES (?, ?)');
    insertInfo.run('restaurant_name', 'Sarab Restaurant');
    insertInfo.run('phone', '+1 (800) 123-4567');
    insertInfo.run('email', 'hello@sarabfood.com');
    insertInfo.run('address', '42 Flavor Street, Manhattan, NY 10001');
    insertInfo.run('delivery_tag', 'Free Delivery Today!');
    console.log('-> Dodano informacje o restauracji');
}

// Podstrony portalu klienta
const pagesCount = db.prepare('SELECT COUNT(*) as count FROM site_pages').get().count;
if (pagesCount === 0) {
    const insertPage = db.prepare(`
        INSERT INTO site_pages (
            slug, nav_label, is_visible, sort_order, show_banner, layout_style,
            banner_title, banner_subtitle, section_label, section_title, section_description
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertPage.run(
        'home', 'Home', 1, 1, 1, 'standard',
        'Delicious Fast Food for Every Moment',
        '#1 Rated Fast Food Restaurant in New York',
        'What We Offer',
        'Browse by Category',
        'Experience bold flavors crafted from premium ingredients. From crispy burgers to gourmet pizzas - every bite is an adventure worth savoring.'
    );
    insertPage.run(
        'about', 'About', 1, 2, 1, 'standard',
        'About Our Restaurant',
        'Our Heritage & Passion',
        'Our Story',
        'We Invite You to Visit Our Food Restaurant',
        'Founded in 2012, Sarab began as a small corner joint with a big dream - to serve food that brings people together. Today we are proud to serve thousands of happy customers every week with the same passion that started it all.'
    );
    insertPage.run(
        'menu', 'Menu', 1, 3, 1, 'standard',
        'Our Delicious Menu',
        'Handcrafted Flavors',
        "What's Cooking",
        'Our Delicious Menu',
        'From sizzling burgers to exotic world cuisines - find your favourite in our menu'
    );
    insertPage.run(
        'chefs', 'Chefs', 1, 4, 1, 'standard',
        'Meet Our Culinary Masters',
        'The Team Behind The Flavor',
        'The Culinary Team',
        'Meet Our Expert Chefs',
        'We are always looking for talented chefs and kitchen staff to join our growing family.'
    );
    insertPage.run(
        'reservation', 'Reservation', 1, 5, 1, 'standard',
        'Book Your Table',
        'Dine In With Us',
        'Book a Table',
        'Make a Reservation',
        'Reserve your table for a memorable dining experience. We recommend booking 24 hours in advance for weekend evenings.'
    );
    insertPage.run(
        'reviews', 'Reviews', 1, 6, 1, 'standard',
        'Customer Reviews & Feedback',
        'What Our Guests Say',
        'What People Say',
        'Our Customers Feedback',
        'Share your experience with our team and other guests.'
    );
    insertPage.run(
        'contact', 'Contact', 1, 7, 1, 'standard',
        'Get In Touch',
        'We Are Here For You',
        'Get In Touch',
        'Contact Us',
        "Have a question, feedback, or want to plan a special event? We'd love to hear from you."
    );
    console.log('-> Dodano konfiguracje podstron portalu klienta');
}

// Ustawienia sekcji podstrony About (przelaczniki ON/OFF i naglowki)
const insertInfoIgnore = db.prepare('INSERT OR IGNORE INTO restaurant_info (key, value) VALUES (?, ?)');
insertInfoIgnore.run('about_show_intro', '1');
insertInfoIgnore.run('about_show_history', '1');
insertInfoIgnore.run('about_show_gallery', '1');
insertInfoIgnore.run('about_history_label', 'Our Journey');
insertInfoIgnore.run('about_history_title', 'A History of Restaurant');
insertInfoIgnore.run('about_history_desc', 'From humble beginnings to the city\'s most beloved restaurant - every chapter written with passion.');
insertInfoIgnore.run('about_gallery_label', 'Food Showcase');
insertInfoIgnore.run('about_gallery_title', "Let's See Our Fast Food");

// Ustawienia sekcji podstrony Menu (przelaczniki ON/OFF i tresci)
insertInfoIgnore.run('menu_show_grid', '1');
insertInfoIgnore.run('menu_show_special', '1');
insertInfoIgnore.run('menu_special_tag', 'Limited Time Offer');
insertInfoIgnore.run('menu_special_title', 'Get 30% Off Our Signature Burger Meal');
insertInfoIgnore.run('menu_special_desc', "Don't miss our weekend special - grab our award-winning signature burger combo with loaded fries and a premium shake at an unbeatable price.");
insertInfoIgnore.run('menu_special_old_price', '$24.99');
insertInfoIgnore.run('menu_special_price', '$17.49');
insertInfoIgnore.run('menu_special_image', '/img/off-img.jpg');

// Ustawienia sekcji podstrony Chefs (przelaczniki ON/OFF i tresci)
insertInfoIgnore.run('chefs_show_grid', '1');
insertInfoIgnore.run('chefs_show_careers', '1');
insertInfoIgnore.run('chefs_careers_title', 'Passionate About Cooking?');
insertInfoIgnore.run('chefs_careers_desc', 'We are always looking for talented chefs and kitchen staff to join our growing family.');
insertInfoIgnore.run('chefs_careers_btn', 'Contact Careers');

// Wyrozniki na podstronie About
const featCount = db.prepare('SELECT COUNT(*) as count FROM about_features').get().count;
if (featCount === 0) {
    const insertFeat = db.prepare('INSERT INTO about_features (title, description, icon_class, color_class, sort_order) VALUES (?, ?, ?, ?, ?)');
    insertFeat.run('100% Fresh Ingredients', 'We source locally and sustainably. Every ingredient is hand-picked daily for maximum freshness.', 'fas fa-leaf', 'r', 1);
    insertFeat.run('Award-Winning Recipes', 'Our signature recipes have won national culinary awards 5 years in a row.', 'fas fa-award', 'y', 2);
    insertFeat.run('Lightning-Fast Delivery', 'Order online and get hot, fresh food at your door in under 25 minutes, guaranteed.', 'fas fa-shipping-fast', 'g', 3);
    console.log('-> Dodano wyrozniki podstrony About');
}

// Linia czasu (History) na podstronie About
const timelineCount = db.prepare('SELECT COUNT(*) as count FROM about_timeline').get().count;
if (timelineCount === 0) {
    const insertTl = db.prepare('INSERT INTO about_timeline (year, title, description) VALUES (?, ?, ?)');
    insertTl.run(2012, 'Evolution of Restaurants', 'Sarab opens its first 20-seat diner on Flavor Street. Within 3 months, lines stretch around the block every evening as word of our food spreads.');
    insertTl.run(2015, 'Fine Dining & The Concept', 'Expanding the vision - we introduced our signature tasting menu and hired our first Michelin-trained chef, elevating our craft to remarkable new heights.');
    insertTl.run(2019, 'Modern Fast Food Origins', 'Launched our signature fast-food line, merging gourmet quality with speed and convenience. Within 6 months we won 3 prestigious culinary awards nationally.');
    insertTl.run(2026, 'National Expansion', 'Now operating in 8 cities across the US with an online delivery platform handling 10,000+ orders weekly - and growing every single day.');
    console.log('-> Dodano historie (timeline) podstrony About');
}

// Galeria (Food Showcase) na podstronie About
const galleryCount = db.prepare('SELECT COUNT(*) as count FROM about_gallery').get().count;
if (galleryCount === 0) {
    const insertGal = db.prepare('INSERT INTO about_gallery (image, title, description, sort_order) VALUES (?, ?, ?, ?)');
    insertGal.run('/img/portfolio/work1.jpg', 'Gourmet Burgers', 'Our award-winning smash burgers, hand-crafted with 100% premium beef, aged cheddar and house-made sauces.', 1);
    insertGal.run('/img/portfolio/work2.jpg', 'Wood-Fired Pizza', 'Authentic Neapolitan-style pizzas fired at 900deg F in our wood-burning stone oven for the perfect char.', 2);
    insertGal.run('/img/portfolio/work3.jpg', 'Crispy Fried Chicken', 'Double-brined, hand-battered chicken fried to golden perfection using our 15-spice secret blend.', 3);
    insertGal.run('/img/portfolio/work4.jpg', 'Sweet Desserts', 'Handcrafted desserts - from molten lava cakes to artisan ice cream sundaes and seasonal pastries.', 4);
    insertGal.run('/img/portfolio/work5.jpg', 'Fresh Wraps & Rolls', 'Loaded fresh wraps packed with grilled proteins, crunchy vegetables and our house-made sauces.', 5);
    console.log('-> Dodano galerie podstrony About');
}

// Przyklady: angielski do *_en, polski ze slownika
const pl = require('../locales/pl.json');
for (const [table, fields] of Object.entries(db.EN_COLUMNS)) {
    if (table === 'menu_items') continue; // dania maja polskie dane od razu
    const key = table === 'site_pages' ? 'slug' : 'id';
    db.prepare(`SELECT * FROM ${table}`).all().forEach(row => {
        fields.forEach(f => {
            if (row[f + '_en'] == null && pl[row[f]] !== undefined) {
                db.prepare(`UPDATE ${table} SET ${f}_en = ?, ${f} = ? WHERE ${key} = ?`).run(row[f], pl[row[f]], row[key]);
            }
        });
    });
}
// To samo dla tekstow w restaurant_info
const INFO_TEXT_KEYS = ['about_history_label', 'about_history_title', 'about_history_desc', 'about_gallery_label',
    'about_gallery_title', 'menu_special_tag', 'chefs_careers_title', 'chefs_careers_desc', 'chefs_careers_btn'];
INFO_TEXT_KEYS.forEach(k => {
    const row = db.prepare('SELECT value FROM restaurant_info WHERE key = ?').get(k);
    const hasEn = db.prepare('SELECT 1 FROM restaurant_info WHERE key = ?').get(k + '_en');
    if (row && !hasEn && pl[row.value] !== undefined) {
        insertInfoIgnore.run(k + '_en', row.value);
        db.prepare('UPDATE restaurant_info SET value = ? WHERE key = ?').run(pl[row.value], k);
    }
});

// Hasla zapisane jawnie zamieniane na hash Argon2id
(async () => {
    const plain = db.prepare("SELECT id, password FROM users WHERE password NOT LIKE '$argon2%'").all();
    for (const u of plain) {
        const hash = await argon2.hash(u.password, { type: argon2.argon2id });
        db.prepare('UPDATE users SET password = ? WHERE id = ?').run(hash, u.id);
    }
    console.log('Inicjalizacja bazy zakonczona pomyslnie!');
})();
