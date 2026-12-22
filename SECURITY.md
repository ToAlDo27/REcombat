# Security / Безопасность

- REcombat is a client-side Owlbear Rodeo extension. Never commit OAuth access/refresh tokens, credentials, private keys, local test artifacts, or real room invitation codes.
- LSS tokens remain in the GM's browser storage. The shared scene journal is not a private secret store: hidden HP/AC is an interface visibility rule, not encryption.
- Report a vulnerability privately to the repository maintainer; do not attach live tokens or room codes to public issues. If a credential was exposed, revoke or rotate it first. Removing a file or rewriting Git history alone is insufficient.
- For development use a supported Node.js version (22.22.2+ or 24.15+), install the lockfile with `npm ci --ignore-scripts`, and run `npm audit`. Do not expose the development or test server to the Internet.
- The publication workflow uses pinned actions, minimal permissions, and a dependency audit before building. The distributed ZIP contains only built pages, assets, and license notices, not the source tree or local data.

Уязвимости лучше сообщать владельцу репозитория приватно. Не публикуйте настоящие OAuth-токены, коды комнат и персональные данные в issues. Наличие скрытых ХП/КЗ в интерфейсе не означает шифрование общей сцены Owlbear.
