        if (!strcmp(action, "tap-left") || !strcmp(action, "tap-right")) {
            cJSON *start = param("type", "touchStart");
            cJSON *point = cJSON_CreateObject();
            cJSON_AddNumberToObject(point, "x", !strcmp(action, "tap-left") ? 30 : 560);
            cJSON_AddNumberToObject(point, "y", 200);
            cJSON_AddItemToArray(cJSON_AddArrayToObject(start, "touchPoints"), point);
            send_command("Input.dispatchTouchEvent", start);
            cJSON *end = param("type", "touchEnd");
            cJSON_AddArrayToObject(end, "touchPoints");
            send_command("Input.dispatchTouchEvent", end);
        }
