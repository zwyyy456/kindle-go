// Fixed one-byte requests on the private reader/window socket.
enum display_request {
    LAYOUT = '?', FULL = 'f', TOUCH_NEXT = '>', TOUCH_PREV = '<',
    BEGIN = 'b', NEXT = 'n', PREV = 'p', CANCEL = 'c',
    RESTORE = 'r', RESTORE_HOME = 'h'
};
