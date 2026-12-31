<?php
// ruleid: php-injection
shell_exec("ping " . $_GET["host"]);
// ok
shell_exec("ping " . escapeshellarg($_GET["host"]));
// ruleid: php-xss
echo $_GET["name"];
// ok
echo htmlspecialchars($_GET["name"]);
