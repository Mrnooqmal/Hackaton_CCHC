const js = require('@eslint/js');
const globals = require('globals');

module.exports = [
    { ignores: ['node_modules/**', '.serverless/**'] },
    js.configs.recommended,
    {
        files: ['**/*.js'],
        languageOptions: {
            ecmaVersion: 2024,
            sourceType: 'commonjs',
            globals: { ...globals.node },
        },
        rules: {
            'no-unused-vars': 'warn',
            'no-useless-escape': 'warn',
            'no-regex-spaces': 'warn',
            'no-control-regex': 'warn',
            'id-match': ['error', '^[A-Za-z_$][A-Za-z0-9_$]*$', { properties: false, onlyDeclarations: true }],
        },
    },
];
