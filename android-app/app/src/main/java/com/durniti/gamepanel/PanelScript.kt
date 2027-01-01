package com.durniti.gamepanel

/**
 * The encoded bookmarklet loader, kept as base64 exactly like
 * bookmarklet-encoded.txt on GitHub. At runtime the WebView decodes it
 * and runs the loader, which then fetches and runs the encoded panel.
 */
object PanelScript {

    private const val ENCODED_LOADER_B64 = "KGFzeW5jKCk9Pntjb25zdCBkPXg9Pm5ldyBUZXh0RGVjb2RlcigpLmRlY29kZShVaW50OEFycmF5LmZyb20oYXRvYih4LnJlcGxhY2UoL1xzL2csJycpKSxjPT5jLmNoYXJDb2RlQXQoMCkpKTtsZXQgcz0nJzt0cnl7Y29uc3Qgaj1hd2FpdChhd2FpdCBmZXRjaCgnaHR0cHM6Ly9hcGkuZ2l0aHViLmNvbS9yZXBvcy90b2ZhenphbGhhY2tlcjMtY2xvdWQvQ2FsbC1PZi1EdXJuaW5pL2NvbnRlbnRzL2R1cm5pdGktcGFuZWwuanM/cmVmPW1haW4mdD0nK0RhdGUubm93KCkse2NhY2hlOiduby1zdG9yZSd9KSkuanNvbigpO3M9ZChqLmNvbnRlbnR8fCcnKX1jYXRjaChlKXt9aWYoIXMpcz0oYXdhaXQoYXdhaXQgZmV0Y2goJ2h0dHBzOi8vcmF3LmdpdGh1YnVzZXJjb250ZW50LmNvbS90b2ZhenphbGhhY2tlcjMtY2xvdWQvQ2FsbC1PZi1EdXJuaW5pL21haW4vZHVybml0aS1wYW5lbC5qcz92PScrRGF0ZS5ub3coKSx7Y2FjaGU6J25vLXN0b3JlJ30pKS50ZXh0KCkpLnRyaW0oKTt0cnl7Y29uc3QgeD1kKHMpO2lmKHgmJnguaW5kZXhPZignKGZ1bmN0aW9uKCknKT09PTApcz14fWNhdGNoKGUpe31pZihzKSgwLGV2YWwpKHMpO30pKCk="

    fun launcherJs(): String =
        "(()=>{const s=new TextDecoder().decode(Uint8Array.from(atob(\"" +
            ENCODED_LOADER_B64 +
            "\"),c=>c.charCodeAt(0)));(0,eval)(s)})()"
}
