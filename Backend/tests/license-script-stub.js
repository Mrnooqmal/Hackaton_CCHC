const fs = require('fs');

const out = process.env.LICENSE_STUB_OUT;
const record = (entry) => fs.appendFileSync(out, `${JSON.stringify(entry)}\n`);

const { LicenciaService } = require('../lib/services/LicenciaService');
LicenciaService.emitir = async (input) => {
    record({ call: 'emitir', email: input.email });
    return { token: 'token-de-prueba', licenciaId: 'lic-1', expiraEn: '2027-01-01T00:00:00.000Z' };
};

const notifications = require('../handlers/notifications/handler');
notifications.sendOnboardingLicenseEmail = async (email) => {
    record({ call: 'correo', email });
    return { sent: true };
};
