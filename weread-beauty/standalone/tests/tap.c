        if (!strcmp(action, "tap-left") || !strcmp(action, "tap-right")) {
            cJSON *start = param("type", "touchStart");
            cJSON *point = cJSON_CreateObject();
            cJSON_AddNumberToObject(point, "x", !strcmp(action, "tap-left") ? 30 : 485);
            cJSON_AddNumberToObject(point, "y", 200);
            cJSON_AddItemToArray(cJSON_AddArrayToObject(start, "touchPoints"), point);
            send_command("Input.dispatchTouchEvent", start);
            cJSON *end = param("type", "touchEnd");
            cJSON_AddArrayToObject(end, "touchPoints");
            send_command("Input.dispatchTouchEvent", end);
        }
        if (!strcmp(action, "hold") || !strcmp(action, "release")) {
            cJSON *args = param("type", !strcmp(action, "hold") ? "touchStart" : "touchEnd");
            cJSON *points = cJSON_AddArrayToObject(args, "touchPoints");
            if (!strcmp(action, "hold")) {
                cJSON *point = cJSON_CreateObject();
                cJSON_AddNumberToObject(point, "x", 22);
                cJSON_AddNumberToObject(point, "y", 24);
                cJSON_AddItemToArray(points, point);
            }
            send_command("Input.dispatchTouchEvent", args);
        }
        if (!strcmp(action, "page-up") || !strcmp(action, "page-down")) {
            bool upper = !strcmp(action, "page-up");
            for (int i = 0; i < 2; i++) {
                cJSON *args = param("type", i ? "keyUp" : "rawKeyDown");
                cJSON_AddStringToObject(args, "key", upper ? "PageUp" : "PageDown");
                cJSON_AddNumberToObject(args, "windowsVirtualKeyCode", upper ? 33 : 34);
                send_command("Input.dispatchKeyEvent", args);
            }
        }
