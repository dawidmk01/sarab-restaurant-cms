const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');

// Sciezka do pliku bazy SQLite (domyslnie lokalna, w Dockerze przez zmienna DB_PATH)
const dbPath = process.env.DB_PATH || path.join(__dirname, 'restaurant.sqlite');
fs.mkdirSync(path.dirname(dbPath), { recursive: true });

// Polaczenie z baza
const db = new Database(dbPath, {
    // verbose: console.log // odkomentuj, jesli chcesz widziec kazde zapytanie SQL w konsoli
});

// Wlaczenie obslugi kluczy obcych (foreign keys) w SQLite
db.pragma('foreign_keys = ON');

// Tabele i pola z wersja angielska (kolumny *_en)
const EN_COLUMNS = {
    menu_items: ['name', 'short_desc', 'description'],
    site_pages: ['nav_label', 'banner_title', 'banner_subtitle', 'section_label', 'section_title', 'section_description'],
    about_features: ['title', 'description'],
    about_timeline: ['title', 'description'],
    about_gallery: ['title', 'description'],
    chefs: ['role', 'experience', 'bio']
};
// Dodaje brakujace kolumny *_en (tez w starej bazie)
db.addEnColumns = () => {
    for (const [table, fields] of Object.entries(EN_COLUMNS)) {
        const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
        if (!cols.length) continue;
        fields.forEach(f => {
            if (!cols.includes(f + '_en')) db.exec(`ALTER TABLE ${table} ADD COLUMN ${f}_en TEXT`);
        });
    }
    // Kto obsluzyl rezerwacje, zatwierdzil opinie, przeczytal wiadomosc
    for (const [table, col] of [['reservations', 'handled_by'], ['reviews', 'approved_by'], ['contact_messages', 'read_by']]) {
        const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
        if (cols.length && !cols.includes(col)) {
            db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} INTEGER REFERENCES users(id) ON DELETE SET NULL`);
        }
    }
};
db.EN_COLUMNS = EN_COLUMNS;
db.addEnColumns();

module.exports = db;
