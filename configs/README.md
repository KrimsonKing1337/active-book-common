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

`import-x/order` размещает спецификаторы с `type` перед спецификаторами значений
внутри именованного импорта. Алфавитная сортировка не применяется.
`object-newline/object-newline` проверяет перенос импортов длиннее 120 символов
и многострочное оформление списков из трёх и более именованных импортов
или экспортов. Для отдельных строк с путями модулей действует узкое исключение
из общего ограничения длины строки. Порог для переносов и `max-len` задан
в общей константе `maxCodeLineLength`.

Штатный `lint:ts:check` проверяет TS/TSX в `src/` и `tests/` Core, а также
в `apps/`, `packages/` и `tests/` Editor. Сценарии и вспомогательные файлы
в `tests/` проверяются и на JavaScript. В Core это `.js`, в Editor — `.js`
и `.mjs`. Конфигурационные тесты запускаются один раз через `test:scripts`,
в том числе из общей группы `check` в Common.

`lint:ts` и `lint:css` вызывают соответствующие команды `:check` с `--fix`.
Хуки `lint-staged` применяют исправления к подготовленным файлам в тех же
каталогах и с теми же расширениями. Настройки линтеров исключают результаты
сборки, отчёты и отдельно поставляемую тестовую библиотеку Editor.

Корневые конфигурации и каталог `scripts/` используют разные среды и способы
загрузки модулей. Штатные маски их не охватывают. Для изменений таких файлов
используйте подходящую проверку синтаксиса, типов или конфигурации и запускайте
команду, которая их загружает. Конфигурации Vite внутри рабочих пакетов Editor
попадают под его маски.

Правила `active-book-jsx` проверяют границы содержимого, JSX после `&&`,
многострочные обработчики и группировку пропсов `on…`. Проверки расположения
закрывающего тега, пустых строк между соседями и самозакрывающихся тегов
используют Stylistic.
При форматировании учитываются строчное смешанное содержимое, значимые
пробелы, `pre`, `textarea` и явные настройки `whiteSpace` в объекте `style`.
Дополнительные контексты сохранения пробелов, включая внешние стили,
проверяются при ревью.

Порядок пропсов проверяется внутри групп, разделённых spread. В них ESLint
указывает на нарушение без перестановки вычисляемых значений. Отделение
завершающей группы из трёх и более обработчиков допускает безопасное
исправление пробелов. Сложность однострочного обработчика оценивается при ревью.

## Oxlint

Oxlint проверяет циклы импортов. Общая конфигурация
[`linters/oxlint.js`](linters/oxlint.js) включает только `import/no-cycle`,
исключает внешние npm-зависимости и type-only импорты и снимает ограничение
глубины поиска. ESLint выполняет остальные настроенные проверки JS/TS.

Core и Editor устанавливают Oxlint как локальную `devDependency`. Версия
для потребителей задана в `activeBook.devDependencies` Common и синхронизируется
через `npm run deps:sync`. Common также устанавливает Oxlint для своих
инфраструктурных тестов.

Локальный `oxlint.config.ts` использует общую конфигурацию через публичный путь
и при необходимости дополняет пути исключений.

```ts
export { default } from '@active-book/common/oxlint';
```

`npm run lint:cycles` напрямую запускает локальный Oxlint. В Core команда
проверяет `src` и `tests`, в Editor — `apps`, `packages` и `tests`.
Проверяются разрешаемые импорты JavaScript и TypeScript. Результаты сборки,
отчёты и отдельные внешние артефакты исключены. Явный параметр
`-c oxlint.config.ts` отключает поиск вложенных конфигураций.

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

Stylelint проверяет CSS и SCSS в тех же каталогах, что и ESLint.
Общие правила для стилей и порядок свойств используются из одного места. Extends/plugins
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
