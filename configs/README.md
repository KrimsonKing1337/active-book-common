# Общие конфигурации

Все потребители устанавливают `@active-book/common: file:../active-book-common`.
Сначала выполните npm ci в common: npm file:-ссылка разрешается в исходный каталог,
поэтому зависимости самого config-пакета должны быть установлены там.

## ESLint

```js
import { defineConfig, globalIgnores } from 'eslint/config';
import common, { importOrder } from '@active-book/common/eslint';

export default defineConfig([
  globalIgnores(['dist/**']),
  {
    extends: [common],
    rules: {
      'import-x/order': ['error', {
        ...importOrder,
        pathGroups: [{ pattern: '@app{,/**}', group: 'internal' }],
      }],
    },
  },
]);
```

Common задаёт рекомендованные правила ESLint и TypeScript ESLint, парсер, общие
плагины, форматирование, JSX/Hooks и группы `import-x/order`. Core и Editor
добавляют исключения и группы импортов для локальных алиасов. Core также
подключает правила Jest. ESLint разбирает TypeScript без `parserOptions.project`.
Проверки типов выполняют команды `typecheck` и `typecheck:test`.
Исполняемый ESLint — локальная devDependency, согласованная с peerDependency Common.

Штатный `lint:ts:check` проверяет TS/TSX в `src` Core и в `apps` и `packages`
Editor. Корневые `tests/` Core и Editor и JS-скрипты в эту проверку не входят.

## Oxlint

Oxlint проверяет циклы импортов. Общая конфигурация
[`linters/oxlint.js`](linters/oxlint.js) включает только `import/no-cycle`,
исключает внешние npm-зависимости и type-only импорты и снимает ограничение
глубины поиска. ESLint выполняет остальные настроенные проверки TS/TSX.

Core и Editor устанавливают Oxlint как локальную `devDependency`. Версия
для потребителей задана в `activeBook.devDependencies` Common и синхронизируется
через `npm run deps:sync`. Common также устанавливает Oxlint для своих
инфраструктурных тестов.

Локальный `oxlint.config.ts` реэкспортирует конфигурацию через публичный путь:

```ts
export { default } from '@active-book/common/oxlint';
```

`npm run lint:cycles` напрямую запускает локальный Oxlint. В Core команда
проверяет `src`, в Editor — `apps` и `packages`. Общие `ignorePatterns`
исключают JS, JSX, MJS, CJS, MTS, CTS и файлы с именем `d.ts` относительно
корня потребителя. Явный параметр `-c oxlint.config.ts` отключает поиск
вложенных конфигураций.

Из Common команда `npm run lint:cycles` запускает эту проверку в зарегистрированных
репозиториях. `npm run lint` выполняет по порядку Oxlint, ESLint и Stylelint,
продолжает после диагностических ошибок и возвращает общий ненулевой код при сбое.
Локальная команда `npm run check` в Editor использует тот же runner в режиме
`--local`. Этот режим берёт текущий каталог npm-скрипта, поэтому работает
с той копией Editor, из которой запущена команда.

Oxlint определяет ближайший подходящий `tsconfig.json` для каждого файла.
Единый `--tsconfig` для Editor перекрыл бы алиасы отдельных приложений.
В Oxlint 1.96.0 автоматическое определение может пропустить `paths`, если они
унаследованы вместе с `include` из конфигурации в подкаталоге, а входная
конфигурация содержит только `extends`. В Editor корневая конфигурация тестов
наследует алиасы приложения через `tsconfig.test.json` со своим `include`.
Этот сценарий покрыт инфраструктурным тестом. [oxc#25790](https://github.com/oxc-project/oxc/issues/25790)

## Stylelint

Локальная .stylelintrc.js:

```js
export { default } from '@active-book/common/stylelint';
```

Общие SCSS rules и весь style-order используются из одного места. Extends/plugins
разрешаются через createRequire относительно common; локальным repos не нужны копии
плагинов или config/styles/config-order. Локальные дополнительные rules можно добавить
обычным Stylelint extends.

## TypeScript

Используйте стандартный extends, например `"extends": "@active-book/common/tsconfig.library.json"`.
Base задаёт strict и явное forceConsistentCasingInFileNames (и ранее включённое по
умолчанию в TypeScript 5.9). Library задаёт общие настройки emit/interop/SCSS-проектов
ядра и библиотек. App задаёт ES2022/DOM, Bundler resolution и noEmit для editor.

Локально остаются target библиотек, lib, moduleResolution types, JSX приложений,
exactOptionalPropertyTypes, types, aliases, include/exclude, baseUrl и outDir.
Практически пустой tsconfig.base.json editor теперь подключает профиль app; workspaces
наследуют его. Набор прежних compilerOptions проверен через tsc --showConfig.

## Vitest

Export @active-book/common/vitest содержит default coverage config и профили unit,
component, browser(mode). Browser имеет Playwright, headless Chromium, slowMo=300 в
preview и прежнее правило имён screenshot: tests/screenshots/<test>/<name>-<browser>-<platform>.
Это небольшой профиль с одним параметром режима, без универсального конструктора.

В editor используются стандартные mergeConfig/defineConfig и extends:true у проектов.
Root, coverage include, test include, setupFiles, Vite config/plugins, aliases и
optimizeDeps остаются в его vitest.config.ts. Профили применяются и в отдельном
временном проекте в тестах common. Jest и Vite-конфигурации сборки не переносились.
