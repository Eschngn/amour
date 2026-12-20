package com.chengliuxiang.amour.common.web;

import com.chengliuxiang.amour.common.utils.ApiLogSupport;
import com.chengliuxiang.amour.common.utils.LogSensitiveMasker;
import com.chengliuxiang.amour.common.utils.SqlLogSupport;
import com.fasterxml.jackson.core.JsonEncoding;
import com.fasterxml.jackson.core.JsonFactory;
import com.fasterxml.jackson.core.JsonGenerator;
import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.JsonToken;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fasterxml.jackson.databind.node.TextNode;

import javax.servlet.http.Part;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Collection;
import java.util.Map;
import java.net.URLDecoder;

/**
 * 请求日志的纯转换规则。预览只读指定上限，截断在脱敏前做，不保留大文件或二进制正文。
 */
public final class RequestLogSupport {
    public static final String CLIENT_HEADER = "X-Client-Type";
    public static final String CLIENT_WEB = "web";
    public static final String CLIENT_MINIPROGRAM = "miniprogram";
    public static final String CLIENT_UNKNOWN = "unknown";
    public static final int MAX_INPUT_BYTES = 16 * 1024;
    public static final int MAX_INPUT_CHARS = 4000;
    public static final int MAX_RESPONSE_CHARS = 4000;
    public static final int MAX_JSON_DEPTH = 12;
    public static final int MAX_EXCEPTION_CHARS = 300;
    public static final String TRUNCATED = "…[已截断]";
    public static final String OMITTED = "[未采集：超出长度或非文本]";
    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final JsonFactory JSON_FACTORY = new JsonFactory();

    private RequestLogSupport() {
    }

    public static String clientType(String header) {
        if (CLIENT_WEB.equals(header) || CLIENT_MINIPROGRAM.equals(header)) {
            return header;
        }
        return CLIENT_UNKNOWN;
    }

    /** 不信任任意转发头；仅 loopback 可直接拨入本机后端。 */
    public static String clientIp(String remoteAddr, String forwardedFor) {
        if (remoteAddr == null) {
            return "";
        }
        String remote = remoteAddr.replace("\u0000", "").trim();
        if (isLoopback(remote) && forwardedFor != null && !forwardedFor.isEmpty()) {
            String first = forwardedFor.split(",", 2)[0].trim();
            if (!first.isEmpty() && first.length() <= 64 && first.matches("[0-9a-fA-F:.]+")) {
                return first;
            }
        }
        return remote.length() <= 64 ? remote : remote.substring(0, 64);
    }

    private static boolean isLoopback(String address) {
        return "::1".equals(address) || "0:0:0:0:0:0:0:1".equals(address)
                || address.matches("127(?:\\.\\d{1,3}){3}");
    }

    public static String jsonFailureCode(String body) {
        if (body == null || body.isEmpty()) {
            return "";
        }
        try {
            JsonNode json = MAPPER.readTree(body);
            JsonNode code = json == null ? null : json.get("errorCode");
            if (code != null && code.isValueNode() && !code.isNull()) {
                return ApiLogSupport.abbreviate(code.asText(), 80);
            }
        } catch (Exception ignored) {
            // 非 Response JSON 或截断响应不能确定错误码，不猜测。
        }
        return "";
    }

    static String text(byte[] bytes, int length, boolean truncated) {
        if (truncated) {
            return OMITTED;
        }
        String value = new String(bytes, 0, Math.min(length, bytes.length), StandardCharsets.UTF_8);
        // 二进制、控制字符或无效文本不写入日志；应用 JSON 本身是 UTF-8。
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (c == '\uFFFD' || (c < 0x20 && c != '\n' && c != '\r' && c != '\t' && c != '\f')) {
                return OMITTED;
            }
        }
        return value;
    }

    public static String formatJson(String input) {
        if (input == null || input.isEmpty()) {
            return "";
        }
        try {
            JsonParser parser = JSON_FACTORY.createParser(input);
            try {
                JsonToken first = parser.nextToken();
                if (first == null) {
                    return "";
                }
                if (first != JsonToken.START_OBJECT && first != JsonToken.START_ARRAY) {
                    return textMasked(input);
                }
                // 最长前缀处理会得到不完整 JSON：用兜底文本脱敏，不假装它是合法对象。
                JsonNode json = readSanitized(parser, first, 0);
                if (json != null && parser.nextToken() == null) {
                    // 合法多字段 JSON 经脱敏重排后也可能膨胀，统一再用字符上限收敛。
                    return limitText(json.toString(), MAX_RESPONSE_CHARS);
                }
            } finally {
                parser.close();
            }
        } catch (Exception ignored) {
            // 文本或解析失败的输入回退为脱敏文本。
        }
        return textMasked(input);
    }

    private static JsonNode readSanitized(JsonParser parser, JsonToken first, int depth) throws IOException {
        if (first == JsonToken.START_OBJECT || first == JsonToken.START_ARRAY) {
            if (depth >= MAX_JSON_DEPTH) {
                int nested = 0;
                JsonToken current = first;
                while (current != null) {
                    if (current == JsonToken.START_OBJECT || current == JsonToken.START_ARRAY) nested++;
                    else if (current == JsonToken.END_OBJECT || current == JsonToken.END_ARRAY) nested--;
                    if (nested == 0) break;
                    current = parser.nextToken();
                }
                if (current == null) throw new IOException("嵌套不完整");
                return new TextNode("[嵌套过深]");
            }
            if (first == JsonToken.START_ARRAY) {
                ArrayNode array = MAPPER.createArrayNode();
                JsonToken next;
                while ((next = parser.nextToken()) != JsonToken.END_ARRAY) {
                    if (next == null) throw new IOException("数组不完整");
                    array.add(readSanitized(parser, next, depth + 1));
                }
                return array;
            }
            ObjectNode object = MAPPER.createObjectNode();
            while (parser.nextToken() != JsonToken.END_OBJECT) {
                if (parser.currentToken() != JsonToken.FIELD_NAME) throw new IOException("对象字段不完整");
                String key = parser.currentName();
                JsonToken valueToken = parser.nextToken();
                if (valueToken == null) throw new IOException("对象值不完整");
                boolean sensitive = isSensitive(key);
                if (sensitive) {
                    JsonNode masked = maskValue(parser, valueToken, depth);
                    if (!masked.isMissingNode()) object.set(cleanKey(key), masked);
                } else {
                    object.set(cleanKey(key), readSanitized(parser, valueToken, depth + 1));
                }
            }
            return object;
        }
        if (first == JsonToken.VALUE_STRING) {
            return TextNode.valueOf(LogSensitiveMasker.mask(limitText(parser.getText(), MAX_RESPONSE_CHARS)));
        }
        if (first == JsonToken.VALUE_NUMBER_INT || first == JsonToken.VALUE_NUMBER_FLOAT
                || first == JsonToken.VALUE_TRUE || first == JsonToken.VALUE_FALSE || first == JsonToken.VALUE_NULL) {
            return readScalar(parser);
        }
        return new TextNode(OMITTED);
    }

    private static JsonNode readScalar(JsonParser parser) {
        switch (parser.currentToken()) {
            case VALUE_TRUE: return MAPPER.getNodeFactory().booleanNode(true);
            case VALUE_FALSE: return MAPPER.getNodeFactory().booleanNode(false);
            case VALUE_NULL: return MAPPER.getNodeFactory().nullNode();
            default:
                return readScalarText(parser, rawScalar(parser));
        }
    }

    private static String rawScalar(JsonParser parser) {
        try {
            return parser.getText();
        } catch (IOException e) {
            return "";
        }
    }

    private static JsonNode readScalarText(JsonParser parser, String raw) {
        if (raw.length() > 64) return new TextNode(OMITTED);
        try {
            return MAPPER.readTree(raw);
        } catch (IOException e) {
            return new TextNode(raw);
        }
    }

    private static JsonNode maskValue(JsonParser parser, JsonToken token, int depth) throws IOException {
        if (token == JsonToken.VALUE_STRING) {
            try {
                // 仅空字符串或空集合明确保留为空；其他敏感数据全部掩码。
                return new TextNode(parser.getText().isEmpty() ? "" : LogSensitiveMasker.MASK);
            } catch (IOException e) {
                throw e;
            }
        }
        if (token == JsonToken.VALUE_NULL) {
            return MAPPER.getNodeFactory().nullNode();
        }
        if (token == JsonToken.START_OBJECT) {
            int count = 0;
            JsonToken next;
            while ((next = parser.nextToken()) != JsonToken.END_OBJECT) {
                if (next == null) throw new IOException("敏感对象不完整");
                if (next == JsonToken.FIELD_NAME) count++;
                skipValue(parser, next, depth + 1);
            }
            return count == 0 ? MAPPER.createObjectNode() : new TextNode(LogSensitiveMasker.MASK);
        }
        if (token == JsonToken.START_ARRAY) {
            int count = 0;
            JsonToken next;
            while ((next = parser.nextToken()) != JsonToken.END_ARRAY) {
                if (next == null) throw new IOException("敏感数组不完整");
                count++;
                skipValue(parser, next, depth + 1);
            }
            return count == 0 ? MAPPER.createArrayNode() : new TextNode(LogSensitiveMasker.MASK);
        }
        if (token == JsonToken.VALUE_TRUE || token == JsonToken.VALUE_FALSE
                || token == JsonToken.VALUE_NUMBER_INT || token == JsonToken.VALUE_NUMBER_FLOAT) {
            return new TextNode(LogSensitiveMasker.MASK);
        }
        return MAPPER.getNodeFactory().missingNode();
    }

    private static void skipValue(JsonParser parser, JsonToken token, int depth) throws IOException {
        if (depth > MAX_JSON_DEPTH + 2) throw new IOException("嵌套过深");
        if (token == JsonToken.START_OBJECT || token == JsonToken.START_ARRAY) {
            boolean object = token == JsonToken.START_OBJECT;
            JsonToken end = object ? JsonToken.END_OBJECT : JsonToken.END_ARRAY;
            while (parser.nextToken() != end) {
                if (parser.currentToken() == null) throw new IOException("结构不完整");
                if (object && parser.currentToken() == JsonToken.FIELD_NAME) {
                    JsonToken value = parser.nextToken();
                    if (value == null) throw new IOException("结构不完整");
                    skipValue(parser, value, depth + 1);
                } else if (!object) {
                    skipValue(parser, parser.currentToken(), depth + 1);
                } else {
                    throw new IOException("对象字段不完整");
                }
            }
        }
    }

    private static String cleanKey(String key) {
        String cleaned = key == null ? "" : key.replaceAll("[\\p{Cntrl}]", "");
        return cleaned.length() > 120 ? cleaned.substring(0, 120) : cleaned;
    }

    public static String textMasked(String input) {
        if (input == null) {
            return "";
        }
        String safe = LogSensitiveMasker.mask(input);
        return limitText(safe, MAX_RESPONSE_CHARS);
    }

    public static String limitText(String input, int max) {
        if (input == null || input.length() <= max) {
            return input;
        }
        int cut = max;
        if (cut > 0 && Character.isHighSurrogate(input.charAt(cut - 1))) {
            cut--;
        }
        return input.substring(0, cut) + TRUNCATED;
    }

    public static String formatForm(Map<String, String[]> parameters) {
        if (parameters == null || parameters.isEmpty()) {
            return "";
        }
        ObjectNode out = MAPPER.createObjectNode();
        for (Map.Entry<String, String[]> entry : parameters.entrySet()) {
            String key = entry.getKey();
            String[] values = entry.getValue() == null ? new String[0] : entry.getValue();
            if (isSensitive(key)) {
                out.put(cleanKey(key), values.length == 0 ? "" : LogSensitiveMasker.MASK);
            } else if (values.length == 1) {
                out.put(cleanKey(key), LogSensitiveMasker.mask(limitText(values[0], MAX_RESPONSE_CHARS)));
            } else {
                ArrayNode array = out.putArray(cleanKey(key));
                for (String value : values) array.add(LogSensitiveMasker.mask(limitText(value, MAX_RESPONSE_CHARS)));
            }
        }
        // 字段很多时脱敏重排后的 JSON 会超过单字段上限，必须对最终结果再收敛。
        return limitText(out.toString(), MAX_RESPONSE_CHARS);
    }

    /** 查询串同样走敏感字段规则，仍只保留有限文本，避免超长 URL 写库。 */
    public static String formatQueryString(String query) {
        if (query == null || query.isEmpty()) {
            return "";
        }
        ObjectNode out = MAPPER.createObjectNode();
        int count = 0;
        for (String pair : query.split("&")) {
            if (count++ >= 64) break;
            if (pair.isEmpty()) continue;
            String[] kv = pair.split("=", 2);
            String key = decodeUrl(kv[0]);
            String value = kv.length == 1 ? "" : decodeUrl(kv[1]);
            if (key.isEmpty()) continue;
            key = cleanKey(key);
            if (isSensitive(key)) {
                out.put(key, value.isEmpty() ? "" : LogSensitiveMasker.MASK);
            } else {
                String masked = LogSensitiveMasker.mask(limitText(value, MAX_RESPONSE_CHARS));
                if (out.has(key)) {
                    ArrayNode existing = out.get(key).isArray() ? (ArrayNode) out.get(key) : null;
                    if (existing == null) {
                        existing = out.putArray(key);
                        existing.add(out.get(key).asText());
                    }
                    existing.add(masked);
                } else {
                    out.put(key, masked);
                }
            }
        }
        return limitText(out.toString(), MAX_RESPONSE_CHARS);
    }

    private static String decodeUrl(String input) {
        try {
            return URLDecoder.decode(input, "UTF-8");
        } catch (Exception e) {
            return input;
        }
    }

    private static String readBounded(Part part) throws IOException {
        byte[] bytes = new byte[MAX_INPUT_BYTES + 1];
        int total = 0;
        try (java.io.InputStream input = part.getInputStream()) {
            int read;
            while (total < bytes.length && (read = input.read(bytes, total, bytes.length - total)) != -1) total += read;
        }
        return total > MAX_INPUT_BYTES ? OMITTED : LogSensitiveMasker.mask(limitText(
                new String(bytes, 0, total, StandardCharsets.UTF_8), MAX_RESPONSE_CHARS));
    }

    private static boolean isSensitive(String key) {
        return key != null && (SqlLogSupport.isSensitiveProperty(key) || LogSensitiveMasker.isSensitiveFieldName(key));
    }

    public static String formatParts(Collection<Part> parts) {
        if (parts == null || parts.isEmpty()) {
            return "";
        }
        ArrayNode out = MAPPER.createArrayNode();
        for (Part part : parts) {
            ObjectNode file = MAPPER.createObjectNode();
            file.put("field", LogSensitiveMasker.mask(limitText(part.getName(), 120)));
            String filename = part.getSubmittedFileName();
            if (filename != null) {
                file.put("filename", LogSensitiveMasker.mask(limitText(filename, 240)));
                file.put("size", part.getSize());
                file.put("contentType", LogSensitiveMasker.mask(limitText(part.getContentType(), 100)));
            } else {
                try {
                    String value = isSensitive(part.getName()) ? LogSensitiveMasker.MASK
                            : part.getSize() > MAX_INPUT_BYTES ? OMITTED : LogSensitiveMasker.mask(limitText(
                            readBounded(part), MAX_RESPONSE_CHARS));
                    file.put("value", value);
                } catch (Exception e) {
                    file.put("value", OMITTED);
                }
            }
            out.add(file);
        }
        // 上传分片较多时文件名等元数据同样可能膨胀，最终按输入摘要上限截断。
        return limitText(out.toString(), MAX_RESPONSE_CHARS);
    }

    public static String exceptionSummary(Throwable throwable) {
        if (throwable == null) {
            return "";
        }
        String message = throwable.getMessage();
        String summary = throwable.getClass().getSimpleName()
                + (message == null || message.trim().isEmpty() ? "" : ": " + message);
        return limitText(LogSensitiveMasker.mask(summary), MAX_EXCEPTION_CHARS);
    }


}
