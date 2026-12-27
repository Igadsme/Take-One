import tseslint from 'typescript-eslint';
export default tseslint.config(
 {ignores:['dist/**','coverage/**','node_modules/**','prisma/generated/**']},
 {files:['src/**/*.ts','test/**/*.ts','prisma/**/*.ts'],languageOptions:{parser:tseslint.parser},rules:{'no-debugger':'error','no-constant-binary-expression':'error','no-unreachable':'error'}}
);
