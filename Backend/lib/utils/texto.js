const cortar = (texto, max) => {
    const s = String(texto ?? '');
    if (s.length <= max) return s;
    return Array.from(s).slice(0, max).join('');
};

module.exports = { cortar };
