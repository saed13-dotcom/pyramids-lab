import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    plugins: {
      "firebase-rules": firebaseRulesPlugin
    },
    rules: {
      "firebase-rules/no-unsupported-methods": "error"
    }
  }
]
