These specs are copied unchanged from https://github.com/gothinkster/realworld/tree/25588846c314b15a5e427ffe816e6b4af7be68c7/specs/e2e (MIT).

One local change: navigation.spec.ts's "should filter articles by tag", where the first popular tag is used, looks for the
tag's tab in `.feed-toggle`: `.nav-link:has-text("test")` also matched the navbar's link to the signed-in user, whose
generated name (`testuser…`) contains the tag (a strict-mode error whenever "test" is the most used tag).
