# Offline & giao tiếp giữa Gateway

Hãy hình dung nhà có hai phòng. Gateway A đọc cảm biến nhiệt độ ở phòng khách. Gateway B nối với quạt ở phòng ngủ. Luật yêu cầu bật quạt khi nhiệt độ phòng khách vượt 30 °C. Khi dịch vụ Cloud hoạt động, backend có thể nhận số đo và quyết định gửi lệnh cho B. Khi đường tới MQTT broker bị đứt nhưng hai ESP32 vẫn ở cùng mạng LAN, A vẫn có thể gửi số đo cho B. B đánh giá bản luật đã tải về rồi bật quạt qua driver của mình. Nếu Wi‑Fi nhà cũng mất, người dùng có thể kết nối trực tiếp vào Wi‑Fi cứu hộ của B để điều khiển thiết bị ở B. Khi MQTT hoạt động trở lại, ESP32 gửi bù nhật ký đã ghi trên flash. Ba đường truyền phục vụ ba mục đích riêng: **UDP chia sẻ số đo trong nhà**, **HTTP mở cổng cứu hộ**, **MQTT chuyển dữ liệu giữa ESP32 và backend**.

## Offline diễn ra ở tầng nào?

| Tình huống | Điều gì còn hoạt động | Điều kiện để minh họa |
| --- | --- | --- |
| Mất Internet hoặc đường tới broker, router vẫn bật | Gateway còn điện vẫn đọc cảm biến và chạy luật đã nạp. Hai gateway trên cùng miền broadcast có thể trao đổi số đo. Điện thoại cùng LAN có thể mở cổng cứu hộ. | Nếu MQTT broker cũng đặt trong LAN và vẫn truy cập được, rút cáp WAN có thể để MQTT tiếp tục online. Muốn demo Edge tiếp quản, xác nhận MQTT của gateway đích thực sự mất. |
| Gateway rớt Wi‑Fi hoặc router tắt | ESP32 còn điện có thể đọc cảm biến và chạy luật dùng dữ liệu đủ trên chính nó. Điện thoại nối trực tiếp vào SoftAP để thao tác trên gateway đó. | Đường UDP liên phòng cần mạng LAN chung. Số đo từ phòng khác ngừng cập nhật khi đường LAN đứt. |
| Gateway mất điện | Các gateway khác còn điện vẫn chạy phần của mình nếu còn đường kết nối cần thiết. Gateway mất điện tiếp tục từ cấu hình đã lưu sau khi cấp điện lại. | Relay và cảm biến gắn vào gateway mất điện phụ thuộc vào phần cứng thực tế. MQTT broker có thể phát LWT sau khi phát hiện mất phiên. |

### Từ lúc bật ESP32 đến vòng lặp

Trong `firmware/src/main.cpp`, `setup()` là đoạn khởi tạo khi ESP32 khởi động. Firmware mở LittleFS, nạp cấu hình đã lưu và dựng lại driver theo cấu hình thiết bị. Rule Engine nạp `rules_offline.json`. Firmware cũng đọc khóa LAN đã lưu. Vì thế một ESP32 từng nhận đủ cấu hình có thể khởi động khi mất đường ra Cloud và tiếp tục làm việc trong phạm vi dữ liệu, luật và phần cứng sẵn có. Một gateway mới cần hoàn tất cấu hình trước để có thiết bị và luật cho bài demo.

Sau đó `loop()` lặp lại các việc như duy trì kết nối, phục vụ web cứu hộ, xử lý gói LAN, đọc cảm biến định kỳ và tiến hành đồng bộ. `LanSensorBus::poll()` chỉ đọc tối đa 8 gói mỗi lượt, để vòng lặp còn thời gian xử lý việc khác. `BulkSyncEngine` kiểm tra trạng thái chờ ACK qua từng lượt; trong thời gian chờ, loop vẫn có thể chạy công việc khác. Cách đọc code dễ nhất là tìm **ai gọi hàm, hàm nhận dữ liệu gì, rồi ai nhận kết quả**. `.h` thường chứa khai báo và kiểu dữ liệu, `.cpp` chứa phần triển khai. Repo cũng để các hàm logic nhỏ và kiểu dữ liệu trực tiếp trong những header như `replay_guard.h`, `rule_set.h` và `bulk_sync_engine.h`.

### Nhóm đã vướng ở đâu trước khi chốt thiết kế?

Ghi chú `issues_and_reviews/offline_issue.md` cho thấy nhóm xuất phát từ việc nâng luật một điều kiện thành luật nhiều điều kiện. Ví dụ nhiệt độ ở phòng khách, cảm biến thứ hai ở hành lang, quạt ở phòng ngủ. Khi mất đường tới broker, nhóm cần quyết định **ai giữ bản luật, ai cấp số đo, số đo cũ bao lâu thì bỏ và ai có quyền bật quạt**. Một hướng là chỉ cho Edge chạy luật trong cùng gateway. Hướng khác là giao cho một ESP32 làm điều phối toàn nhà hoặc cho các gateway gọi nhau trực tiếp. Các phương án khác nhau về việc mất một gateway ảnh hưởng tới bao nhiêu phòng, cần biết bao nhiêu địa chỉ và phải làm gì khi một máy không trả lời.

| Vướng mắc ghi trong dev-notes | Phương án cuối trong code và điều phải chấp nhận |
| --- | --- |
| Cảm biến và quạt ở các ESP32 khác nhau | Gateway có thiết bị hành động giữ luật. Gateway cảm biến phát số đo ra LAN. Khi mất đường tới một cảm biến, luật phụ thuộc vào nó có thể thiếu dữ liệu. |
| Số đo đến lệch nhau | Lấy số gần nhất còn hạn theo thiết bị và metric. Không đòi hai thiết bị có cùng đồng hồ tuyệt đối. |
| Portal và luật liên phòng cần cùng cổng UDP | Gộp PING và TEL lên một socket. Chấp nhận yêu cầu các gateway dùng cùng phiên bản giao thức. |
| Trang Cloud có thể không tải được khi người dùng mở từ đầu | ESP32 tự phục vụ portal. SoftAP giữ một lối vào nếu router mất. |
| Dữ liệu vẫn phát sinh mà flash nhỏ | Giới hạn hàng đợi, tỉa log cũ theo lô và gửi bù theo chunk. Mất mạng lâu có thể mất phần lịch sử cũ. |
| Có mạng lại thì vừa cần trả lịch sử, vừa có lệnh chờ | Log và lệnh là hai luồng riêng. Chống ghi trùng log và an toàn khi phát lại lệnh là hai bài toán khác nhau. |

Nguồn để đọc lại quá trình quyết định: `issues_and_reviews/offline_issue.md` ghi cuộc tranh luận ban đầu, `web_offline/OFFLINE_DESIGN_REVIEW_FOR_THAI.md` ghi cách thu phạm vi portal, `web_offline/OFFLINE_CORE_FULL_FLOW_UAT_AUDIT.md` ghi vấn đề khi ghép nhánh. Các mô tả như cache từ xa 15 giây hay hàng đợi 1.000 dòng thuộc giai đoạn cũ. Phần giải thích bên dưới dùng thông số trong code hiện tại.

### Xác định đoạn nào đã mất kết nối

Tách **điện thoại ↔ API backend**, **ESP32 ↔ router**, **ESP32 ↔ broker** và **backend ↔ broker**. Điện thoại mất đường tới API có thể cần portal trong khi ESP32 vẫn nối MQTT và đang để Cloud thực thi luật. Đèn báo Wi‑Fi ở ESP32 chỉ cho biết còn nối router. Nếu broker đặt ngay trong LAN, rút dây WAN có thể vẫn giữ MQTT. Muốn demo Edge tiếp quản, hãy xác nhận gateway đích thực sự mất MQTT.

Trong sơ đồ cũ, **L0** là luồng Cloud, **L1** là còn LAN nhưng mất đường Cloud, **L2** là dùng SoftAP khi mất router. Cúp nguồn gateway là một tình huống vật lý khác. Hãy hỏi ESP32, relay và thiết bị tải có dùng chung nguồn hay không trước khi kết luận quạt tắt. Điểm này cũng ảnh hưởng đến việc suy ra thời lượng chạy từ log.

## Lý thuyết UDP trước khi đọc firmware

### Datagram, địa chỉ IP và cổng

Một **datagram** là một thông điệp có ranh giới riêng. Ứng dụng gửi một lần với một payload và địa chỉ đích; nếu gói tới nơi thì bên nhận đọc được thông điệp theo ranh giới đó. Địa chỉ IP giúp mạng xác định máy hoặc nhóm máy nhận. **Cổng UDP** xác định tiến trình hoặc socket nào trên máy nhận cần đọc gói. Trong đồ án, các gateway nghe trên UDP **5055**. Đó là cổng ứng dụng phía ESP32, tách với cổng HTTP của portal và cổng MQTT broker.

UDP có header 8 byte gồm cổng nguồn, cổng đích, độ dài và checksum. Nó gửi từng gói mà không bắt tay với đích trước. Việc lệnh gửi trả về thành công cho biết stack mạng phía gửi đã nhận thao tác, còn chuyện từng gateway đã thực sự nhận gói thì UDP không xác nhận. Gói có thể mất, tới trùng hoặc tới sai thứ tự; ứng dụng cần quyết định liệu những tình huống đó có chấp nhận được và phải xử lý ra sao. [RFC 768](https://www.rfc-editor.org/rfc/rfc768.html) · [RFC 8085, mục 3.3](https://www.rfc-editor.org/rfc/rfc8085.html#section-3.3)

### Unicast, broadcast và mạng nội bộ

- **Unicast** gửi tới một địa chỉ cụ thể, ví dụ điện thoại mở HTTP tới IP của gateway B.
- **Broadcast IPv4** phát một gói cho các máy có thể nghe trong cùng miền broadcast. Firmware gửi tới `255.255.255.255:5055`, nên A có thể phát một số đo dù chưa biết IP riêng của B hay có bao nhiêu gateway đang quan tâm.
- **Multicast** gửi tới một nhóm địa chỉ riêng mà các máy tham gia. mDNS dùng multicast để tìm tên cục bộ. Gói `TEL` của đồ án dùng broadcast, còn mDNS phục vụ tra tên `.local`.

Cùng tên Wi‑Fi hoặc cùng có Internet chưa đủ để kết luận hai ESP32 nghe được broadcast của nhau. Router có thể bật cách ly máy khách, Wi‑Fi khách có thể nằm ở VLAN khác, và gói limited broadcast hoạt động trong phạm vi mạng cục bộ. Nếu hai ESP32 cùng online trên web nhưng luật liên phòng chỉ hỏng khi mất MQTT, kiểm tra đường UDP trong LAN là một bước chẩn đoán riêng. [RFC 8085, mục 5](https://www.rfc-editor.org/rfc/rfc8085.html#section-5)

### Vì sao chọn UDP cho số đo liên phòng?

Bài toán của kênh này là **phát số đo định kỳ từ một gateway cho nhiều gateway chưa biết trước địa chỉ**. A có thể phát một lần. B hoặc C tự quyết định có luật nào cần số đo ấy. Ví dụ B vừa nhận 29,8 °C, gói 30,0 °C bị mất và sau đó nhận 30,4 °C. Với bài toán cần giá trị hiện tại, B có thể dùng 30,4 °C thay vì chờ A gửi bù gói 30,0 °C. Việc mất gói vẫn có hệ quả: nếu nhiệt độ vượt ngưỡng thoáng qua và chỉ mẫu bị mất ghi nhận lần vượt đó, B có thể bỏ lỡ sự kiện. Lựa chọn UDP dựa trên tính chất dữ liệu và phạm vi LAN, chứ mỗi thông điệp trong hệ thống còn có yêu cầu riêng về độ tin cậy.

| Cách truyền | Điều ứng dụng nhận được | Phù hợp trong đồ án |
| --- | --- | --- |
| UDP broadcast | Những datagram độc lập gửi ra LAN. Bên nhận tự lọc, kiểm dữ liệu mới và chấp nhận mất một số mẫu. | Số đo lặp theo thời gian và beacon tìm gateway. |
| TCP | Luồng byte có thứ tự trên một kết nối. TCP tự truyền lại khi mất dữ liệu, ứng dụng tự xác định ranh giới thông điệp. Gửi tới nhiều gateway qua TCP trực tiếp cần địa chỉ và kết nối cho từng đích. | HTTP từ trình duyệt tới đúng gateway. |
| MQTT qua broker | Phân phối bản tin theo topic. Cần có đường tới broker và một phiên MQTT phục vụ luồng đó. | Cloud nhận số đo, đẩy cấu hình và nhận log gửi bù. |

Một broker đặt tại nhà cũng là phương án thiết kế có thể dùng cho luồng liên phòng. Đổi lại, việc chạy luật giữa các gateway sẽ phụ thuộc vào máy chạy broker nội bộ. Thiết kế hiện tại để 2 ESP32 trao đổi qua LAN khi broker nằm ngoài tầm truy cập. Với log lịch sử, yêu cầu khác hẳn số đo tức thời: mất một bản ghi bật/tắt có thể làm sai lịch sử hoặc thời lượng, nên firmware giữ log và chờ ACK nghiệp vụ. [RFC 9293, mục 2.2](https://www.rfc-editor.org/rfc/rfc9293.html#section-2.2) · [RFC 8085, mục 3.3](https://www.rfc-editor.org/rfc/rfc8085.html#section-3.3)

### Vì sao ngang hàng mà vẫn giới hạn được công việc?

Nếu A gọi HTTP lần lượt từng gateway, A cần biết các địa chỉ, xử lý khi IP đổi và quyết định chờ bao lâu khi một đích im lặng. Nếu một ESP32 làm master, các luật liên phòng lại phụ thuộc vào master còn điện, còn mạng và còn nhận số đo. Với broadcast, A phát mỗi lần đọc một số đo ra LAN. B và C tự tra luật đang giữ. Broadcast vẫn có chi phí vì nhiều máy cùng nhận và Wi‑Fi có thể bận. Việc giới hạn kích thước khung, số gói xử lý mỗi vòng lặp và chỉ đưa số đo liên quan vào Rule Engine giúp giới hạn công việc trên ESP32. Nếu yêu cầu là xác nhận một lệnh tác động phần cứng hay giữ một bản ghi lịch sử, hệ thống có đường truyền và phản hồi riêng.

## Luồng UDP giữa Gateway A và Gateway B

### Vì sao phải gộp hai bus trên cổng 5055?

Nhánh #60 có bus riêng cho gói JSON chưa ký, dùng PING để nuôi danh bạ portal và cache số đo từ xa 15 giây. B08 bổ sung bus có HMAC cũng trên cổng 5055. Hai thành phần cùng quản lý cổng khiến việc nhận gói trở thành vấn đề tích hợp. Bản gộp #68 đặt một bus ở `firmware/src/lan/`. PING và TEL qua cùng lớp kiểm khung rồi tách ở hai điểm: PING cập nhật danh bạ hàng xóm, TEL đi vào Rule Engine. Cache số đo 15 giây cũ nhường cho `LatestValueStore` với hạn 300 giây. Gói phiên bản cũ bị bỏ, nên khi demo nhiều gateway hãy dùng firmware cùng giao thức. Xem `docs/lan-udp-protocol.md` và ghi chú triển khai B08 ngày 19/11.

Một gateway xuất hiện trong danh bạ chỉ cho thấy PING đã qua kiểm tra. Luật vẫn có thể thiếu TEL vì sai cảm biến, sai metric hoặc dữ liệu đã hết hạn. Lệnh thao tác từ portal đi qua HTTP trực tiếp, nên việc thấy PING cũng chưa chứng minh trình duyệt gửi lệnh thành công.

### Hai loại gói và cách đóng khung

```text
UPJ1|<JSON body>|<tag HMAC-SHA256 gồm 64 ký tự hex>
```

**TEL** mang một lần đọc cảm biến. Body minh họa là `{"t":"TEL","gw":"gateway-a","boot":317,"seq":42,"dev":"sensor-a","m":{"temperature":31.5}}`. ID thực tế đến từ cấu hình. `gw` là định danh controller gửi. `dev` là định danh cảm biến để khớp với điều kiện luật. `m` chỉ giữ metric dạng số; riêng giá trị chuỗi của cảm biến chuyển động PIR (`"DETECTED"` / `"CLEAR"`, không phân biệt hoa thường) được `metric_value::to_number()` quy đổi thành `1` / `0` ngay khi đóng gói `TEL` để Gateway khác đánh giá được luật liên phòng, còn các chuỗi lạ khác bị bỏ qua.

**PING** là gói tự giới thiệu gửi theo chu kỳ 10 giây khi bus sẵn sàng. Nó mang `gw`, `boot`, `seq`, `mac`, `ip` LAN và `spc` (tên phòng tối đa 64 byte UTF-8, lọc ký tự điều khiển và ký tự HTML qua `ping_space_label()`, mặc định `"Chưa gán phòng"` nếu chưa gắn phòng). Gateway nhận dùng các thông tin này để cập nhật danh bạ hàng xóm cho portal đa phòng. Mục quá 30 giây kể từ lần thấy hợp lệ sẽ hết hạn hiển thị. PING ở đây là tên bản tin của ứng dụng; khi đọc Serial, hãy phân biệt nó với công cụ `ping` dùng ICMP.

### Đường đi trong C++

1. `main.cpp` mở bus sau khi Wi‑Fi kết nối, cập nhật định danh và khóa cho bus. Sau lần đọc cảm biến thành công, nó đưa telemetry cho Rule Engine cục bộ rồi gọi `lan_bus.broadcast(...)`. Cùng một lần đọc có thể phục vụ luật trên chính A, gửi LAN và đi theo đường MQTT hoặc hàng đợi tùy trạng thái kết nối.
2. `lan/lan_sensor_bus.cpp` lấy telemetry từ driver, chuẩn hóa JSON rồi nhờ `lan/lan_packet.h` dựng gói. Firmware giới hạn cả khung ở 512 byte, lọc metric số và gửi qua `WiFiUDP` tới `255.255.255.255:5055`. `boot` là định danh ngẫu nhiên của lần khởi động, `seq` tăng dần và dùng chung cho TEL và PING.
3. Gateway B đọc gói trong `poll()`. Nó kiểm kích thước, tiền tố và định dạng tag, tính lại HMAC, sau đó mới parse JSON. Nó bỏ gói của chính mình và dùng `ReplayGuard` để loại gói cũ hoặc trùng.
4. PING hợp lệ cập nhật `PeerGatewayTable`. TEL hợp lệ đi vào callback `on_lan_reading()` tại `main.cpp`. Callback chỉ chuyển số đo cho Rule Engine khi cảm biến xuất hiện trong luật đã nạp và cảm biến đó thuộc gateway khác. Từ đây B có thể dùng số đo phòng A như một đầu vào cho luật của mình.

Đoạn dưới đây là mã rút gọn từ callback thật. `device_id` là ID cảm biến đã đọc từ gói TEL. `metrics` là object số đo đã được kiểm tra. Biến `edge_active` trả lời câu hỏi gateway hiện được phép thực thi hay chỉ cập nhật trạng thái. Giá trị `true` trả về cuối hàm có nghĩa **số đo đã được chuyển vào bộ luật**. Muốn biết relay có được bật hay không, đọc tiếp kết quả xử lý trong `RuleEngine`.

```cpp
bool on_lan_reading(const String& device_id, JsonObject& metrics) {
    if (!rule_engine.references_device(device_id)) return false;
    if (driver_registry.get_driver_by_id(device_id) != nullptr) return false;

    const bool edge_active = !mqtt_handler.is_connected();
    rule_engine.process_reading(device_id, metrics, edge_active);
    return true;
}
```

### Khóa LAN và chống nhận lại gói cũ

Backend cấp một `lanKey` theo **System** qua cấu hình controller. Cả A và B thuộc cùng nhà sẽ nhận cùng khóa. Firmware lưu khóa lên LittleFS để khởi động offline vẫn dùng được. Bus bỏ qua các gói khi thiếu khóa. HMAC-SHA256 tính tag trên đúng chuỗi byte `UPJ1|` cộng body. B có cùng khóa mới có thể kiểm tag và phát hiện body đã bị sửa. Payload vẫn đọc được trên LAN, và mỗi gateway giữ khóa chung nên ranh giới tin cậy là **nhóm gateway cùng nhà**. Khóa của kênh này khác mã MQTT của từng controller dùng ở luồng cảnh báo Edge.

HMAC kiểm tra tính xác thực của nội dung. `boot` và `seq` giúp nhận ra gói cũ còn mang chữ ký hợp lệ. Ví dụ B nhớ gateway A, boot 317, đã nhận seq 42. Gói seq 41 hoặc lần lặp seq 42 sẽ bị bỏ. Seq 44 được chấp nhận dù 43 chưa tới. Nếu A khởi động lại và có boot mới, seq có thể bắt đầu lại từ 1. Bộ lọc nhớ tối đa 16 gateway và 4 boot cho mỗi gateway trong RAM, nên khả năng nhận diện gói cũ dựa trên các mục còn được nhớ. Số đo cũ cũng có giới hạn riêng trong Rule Engine: HMAC và seq hợp lệ chỉ cho biết gói qua được kiểm tra truyền thông.

### Đọc Serial khi luật liên phòng không chạy

| Dấu hiệu | Nên kiểm tra |
| --- | --- |
| `key=no` | Gateway đã claim, gắn phòng và nhận cấu hình từ backend chưa. |
| A tăng `tx_ok`, B có `rx_bad_tag` | Hai gateway có cùng nhà và cùng khóa LAN chưa. Bộ đếm này cũng tăng với khung sai hoặc quá dài. |
| B không tăng `rx_ping` hay `rx_ok` | Kiểm đường broadcast, tình trạng Wi‑Fi và việc cả hai bên đã mở bus. |
| B tăng `rx_ping` nhưng TEL bị bỏ qua | Có thể gateway đã thấy nhau nhưng luật của B chưa tham chiếu đúng cảm biến, hoặc thiết bị và metric gửi lên khác cấu hình luật. |
| B tăng `rx_ok` nhưng relay chưa đổi | Kiểm điều kiện, dữ liệu còn hạn, cooldown, gateway nào đang giữ quyền chạy luật và driver thiết bị đích. |

## Luật liên phòng được thực thi ở đâu?

Backend chọn luật **đang bật và có `syncToEdge`**. Với luật có hành động, nó đặt luật trên gateway nối với thiết bị hành động. Với luật chỉ gửi thông báo, nó chọn gateway của cảm biến trong điều kiện đầu tiên. `EdgeRuleSyncServiceImpl` chuẩn bị danh sách theo từng controller, `ControllerConfigEventListener` đưa luật, version và khóa LAN vào cấu hình, còn `ConfigManager` và `RuleEngine` phía ESP32 lưu và nạp lại. Với ví dụ A đo nhiệt độ và B nối quạt, **B giữ luật và điều khiển quạt**. A phát số đo qua UDP; firmware của B dùng driver đã gán cho quạt để thao tác trên phần cứng của mình.

Ở B, `rule_set.h` lưu giá trị mới nhất theo cặp **device + metric**. Khi có một số đo liên quan, nó lấy giá trị của từng điều kiện. Ví dụ luật có điều kiện nhiệt độ ở A và độ ẩm ở B: hai số đo có thể đến ở hai thời điểm. B ghép các giá trị còn hạn ở lần đánh giá. Ngưỡng hết hạn của ESP32 là 5 phút, tính từ khi giá trị được cập nhật vào bộ nhớ cục bộ. Luật được đánh giá khi có số đo liên quan. Việc giá trị vượt thời hạn sẽ được tính ở lần đánh giá thích hợp tiếp theo.

**Hysteresis** giúp tránh thay đổi qua lại sát ngưỡng. Với phép so sánh `GT`, ngưỡng 30 °C và hysteresis 1 °C, code chuyển điều kiện sang đúng khi nhiệt độ **lớn hơn 31 °C**. Sau đó điều kiện vẫn đúng ở 29 °C và chỉ chuyển về sai khi xuống **dưới 29 °C**. **Cạnh lên** là lúc kết quả chung chuyển từ sai sang đúng. Giữ nhiệt độ ở 32 °C qua nhiều lần đo sẽ giữ cùng trạng thái. **Cooldown** giới hạn tần suất kích hoạt khi có nhiều lần rời và quay lại vùng đúng. Nếu hai luật cùng tranh một khóa lệnh trên một thiết bị trong một lượt đánh giá, luật có số priority nhỏ hơn được xét trước. Khi bằng nhau, Cloud dùng thời điểm tạo rồi ID, và chuyển thứ tự này xuống trong payload. Xem `rule_logic.h`, `rule_arbitration.h` và `RuleConflictResolver.java`.

### Tại sao vẫn đánh giá ở Edge lúc đang online?

Khi MQTT của B đang kết nối, B cập nhật trạng thái điều kiện và cooldown ở chế độ shadow. Luồng Cloud quyết định gửi lệnh dựa vào trạng thái của controller đích mà backend ghi nhận. Khi B mất MQTT, firmware cho phép thực thi luật tại chỗ. Cloud khi thấy B offline có thể ghi nhận cạnh lên và tiến trình cooldown ở chế độ shadow mà không gửi lệnh tới B. Việc cả hai bên vẫn theo dõi điều kiện giúp giảm trường hợp vừa chuyển trạng thái đã kích hoạt lại một điều kiện đang đúng từ trước. Hai phía quan sát kết nối và nhận số đo độc lập, nên ở thời điểm chuyển mạng có thể lệch nhau. Đây là cách phân vai thực dụng, với giới hạn là sự kiện độc lập ở hai phía có thể cùng xuất hiện.

```mermaid
sequenceDiagram
    participant A as ESP32 phòng A
    participant B as ESP32 phòng B
    participant F as Driver quạt phòng B
    A-->>B: UDP TEL mang nhiệt độ 31.5
    B->>B: Kiểm tag, boot, seq và số đo
    B->>B: Đánh giá luật đã nạp
    alt B mất MQTT và luật có cạnh lên ngoài cooldown
        B->>F: Gọi driver bật quạt
        B->>B: Ghi action vào hàng đợi LittleFS
    else B vẫn kết nối MQTT
        B->>B: Cập nhật trạng thái shadow
    end
```

### Số đo cũ, đồng hồ và lúc nào relay thực sự đổi

Ví dụ luật cần nhiệt độ cao ở A và độ ẩm thấp ở B. A gửi lúc 20:00:00, B đọc cảm biến của mình lúc 20:00:03. B lấy hai giá trị mới nhất còn hạn tại lần đánh giá. Firmware dùng mốc lưu tại B để quyết định giá trị còn mới, nên hai ESP32 có thể chạy luật dù chưa đồng bộ đồng hồ tuyệt đối. Điều đánh đổi là hai số đo có thể được đo ở những thời điểm khác nhau. Sau khi A mất mạng, B còn có thể dùng lần đo cuối của A trong khoảng còn hạn. Tới lần đánh giá liên quan sau hạn, `LatestValueStore::get()` trả thiếu giá trị và `rule_logic::step_multi()` xét điều kiện đó là sai. Ghi chú cũ dùng từ `UNKNOWN` để mô tả thiếu dữ liệu. Hành vi hiện tại cần hiểu theo cách code biến đầu vào thiếu thành kết quả điều kiện.

Cạnh xuống cập nhật trạng thái luật. Nếu quạt đang ON và yêu cầu an toàn là tự tắt khi mất số đo, yêu cầu đó cần được thiết kế riêng. Câu “OFF luôn thắng” trong ghi chú cũ cũng cần cập nhật: khi hai luật tranh cùng khóa lệnh trong một lượt, firmware và Cloud dùng priority và thứ tự bản luật. Đó là xử lý xung đột giữa các lượt kích hoạt, còn mất dữ liệu là một tình huống khác.

### Vì sao phải xem bản luật đã nạp, và vì sao relay có thể chớp khi nạp cấu hình?

Lưu luật trên web mới cho biết backend đã ghi thay đổi. Muốn demo Edge, cần kiểm **gateway đích đã áp dụng phiên bản luật** trước khi ngắt MQTT. Backend (`ControllerConfigEventListener`) đóng gói `configVersion`, `rulesVersion`, `rescue_pin` của System, `space_name` của phòng, `lanKey`, danh sách thiết bị và tập luật theo gateway. `ConfigManager` có nhánh áp dụng riêng khi chỉ luật mới hơn (`apply_rules_only`), và lưu `space_name` vào `/config.json` (kể cả giữ lại tên phòng cũ nếu bản tin mới không gửi kèm `space_name` trên cùng `controllerId`) để portal và gói `PING` hiển thị đúng tên phòng sau khi reboot offline. Khi cấu hình thiết bị đổi, firmware có thể phải dựng lại driver. Kiểm `CONFIG_ACK` hoặc log version sau khi nạp. Cấu hình hiện publish với retain tắt và backend có luồng phát cấu hình khi nhận BIRTH. Nếu ESP32 đã offline, nó tiếp tục dùng bản đang lưu.

Báo cáo hardening ghi việc relay đang ON có thể đổi mức khi cấu hình mới tới. Code hiện chụp trạng thái actuator, gọi `clear_all()`, dựng driver mới và phát lại trạng thái đã chụp cho thiết bị còn tồn tại. Trạng thái cuối có thể trở về ON nhưng mức GPIO có thể đổi trong quãng giữa. Muốn khẳng định relay không gián đoạn thì cần quan sát GPIO hoặc thiết bị tải đúng lúc hot-reload. Xem `HOANG_DEFENSE_CORE_TRADEOFFS.md` và `config_manager.cpp`.

## Điều khiển cứu hộ bằng HTTP, mDNS và SoftAP

**mDNS** giúp điện thoại tìm gateway bằng tên cục bộ dạng `esp32-<6 ký tự cuối MAC>.local`. Tên giúp người dùng mở lại đúng gateway khi DHCP đổi IP, miễn mạng và thiết bị khách phân giải được `.local`. Có thể dùng IP LAN nếu máy khách không phân giải được tên. **UDP PING** giúp gateway biết hàng xóm nào đang hiện diện và IP của họ. Portal đa phòng lấy danh sách từ danh bạ này, rồi trình duyệt gọi **HTTP trực tiếp** vào từng gateway. **Lệnh điều khiển cục bộ** đi vào `POST /local/command`. `lan_server.cpp` xác thực quyền cứu hộ như PIN và chuyển lệnh đến driver cục bộ. [RFC 6762, mục 3](https://www.rfc-editor.org/rfc/rfc6762.html#section-3)

Nếu Wi‑Fi nhà mất, ESP32 có thể tự phát một điểm truy cập **SoftAP**. Điện thoại chọn Wi‑Fi của gateway đó rồi mở `http://192.168.4.1`. Đây là mạng trực tiếp giữa điện thoại và gateway được chọn. Trong trạng thái này, code đóng bus UDP LAN khi mất Wi‑Fi và tiếp tục thử nối lại Wi‑Fi đã cấu hình. Khi Wi‑Fi phục hồi, firmware mở lại bus, mDNS và đường kết nối MQTT. Cứu hộ bằng SoftAP phụ thuộc vào việc ESP32 còn điện và có cấu hình điều khiển đã lưu.

### Cổng cứu hộ phải mở được cả khi người dùng vừa mở trình duyệt

Các bản nháp trong `web_offline` từng tách hai ca. **Tab Cloud đã mở**: giao diện có thể còn chạy và đọc danh bạ gateway đã lưu. **Vừa mở trình duyệt trong lúc Internet hỏng**: trang React có thể không tải được hoặc không đăng nhập được. Vì thế việc cache giao diện chỉ giúp một phần. Dữ liệu và API đang ở Cloud vẫn cần Cloud. Portal nhúng trong ESP32 có HTML/JS đóng vào firmware bằng `PROGMEM`, được gateway trả ngay khi người dùng truy cập. File giao diện nằm trong vùng ứng dụng, tách với phân vùng LittleFS chứa cấu hình và log. QR hoặc bookmark là cách chuẩn bị lối vào độc lập. Trong dev-notes, captive portal tự mở và app native từng được thảo luận; luồng có sẵn trong code có thể demo bằng thao tác mở trang trực tiếp.

Khi còn mạng, frontend lưu một danh bạ rút gọn trong `offlineRescue.ts` (khóa `upj_cached_gateways` trong `localStorage`), gồm `id`, `name`, `macAddress`, `ipAddress`, `localMdns`, `spaceName` và `currentVersion`. Danh bạ cho biết **đã từng thấy gateway ở đâu**, còn địa chỉ LAN có thể đổi khi DHCP cấp lại. Hàm `resolveGatewayLanTarget()` ưu tiên `ipAddress` đã lưu và fallback về tên miền mDNS `esp32-<6_hex_cuối_MAC>.local`, đồng thời `OfflineRescueModal.tsx` hiển thị cả nút mở theo IP lẫn nút **mDNS (.local)** để người dùng chuyển nhanh khi IP đổi. Nếu gateway và trình duyệt ở các mạng không thấy nhau, địa chỉ đúng cũng không tạo được kết nối. Với SoftAP, mỗi gateway có một mạng riêng. Cùng địa chỉ `192.168.4.1` có thể xuất hiện trên nhiều mạng, nên điện thoại phải chọn đúng Wi‑Fi của gateway muốn điều khiển.

### Mixed Content, CORS và ai gửi request tới các phòng

Khi đang mở trang HTTPS trên Cloud, gọi ngầm tài nguyên HTTP là tình huống trình duyệt xét Mixed Content. Nút cứu hộ trong `OfflineRescueModal.tsx` mở URL portal thành **trang riêng**. Điều hướng cấp trang nằm ngoài kiểm tra Mixed Content theo đặc tả. Khi portal của A đã tải, JavaScript trong trang gọi `/local/status` của A và có thể gọi trực tiếp gateway B bằng IP nhận từ danh bạ. Việc đổi địa chỉ máy chủ dẫn tới origin khác. Firmware trả CORS header và xử lý tiền kiểm `OPTIONS` để trình duyệt cho phép các lời gọi phù hợp. CORS là quy tắc đọc và gửi request của trình duyệt. Quyền chạy lệnh vẫn được ESP32 kiểm riêng ở `/local/command`. Mạng, quyền truy cập mạng cục bộ và trình duyệt vẫn có thể ảnh hưởng thực tế khi demo. [W3C Mixed Content](https://w3c.github.io/webappsec-mixed-content/) · [Fetch Standard, CORS](https://fetch.spec.whatwg.org/#http-cors-protocol)

Ở luồng đa phòng, **trình duyệt tự gọi từng gateway**, nên ESP32 A không phải chuyển tiếp request điều khiển sang mọi phòng. Nếu B không trả lời thì trang có thể vẫn nhận dữ liệu A. Ví dụ ở LAN, mở portal A để xem cả phòng A và B. Nếu cả nhà chuyển sang SoftAP riêng lẻ, bắt Wi‑Fi A chỉ còn thao tác trên A. Phòng B sẽ cần kết nối Wi‑Fi cứu hộ của B. Đây là giới hạn đã được ghi trong UAT của nhánh E05.

### Lệnh cục bộ dựa vào PIN nào?

Luồng đăng nhập Cloud xác thực tài khoản và quyền trên backend. Cổng cứu hộ nhận lệnh ngay tại ESP32 nên dùng **thông tin đã được cấp trước cho gateway**. Từ bản hardening E05 (#76), mã **PIN cứu hộ 6 chữ số** gắn ở **cấp System** (`systems.rescue_pin`, được `RescuePinUtils` tự sinh khi tạo nhà và kiểm tra loại trừ PIN yếu); mỗi khi đổi PIN ở System, `SystemServiceImpl` phát `ControllerConfigChangedEvent` để `ControllerConfigEventListener` đẩy `rescue_pin` xuống toàn bộ gateway đang hoạt động trong System qua cấu hình MQTT. Firmware nạp PIN từ `/config.json` trên flash khi boot và đồng bộ sang `LanServer`; nếu gateway chưa từng nhận PIN hợp lệ (`rescue_pin` rỗng), `LanServer` từ chối mọi yêu cầu xác thực với mã **403 `RESCUE_PIN_NOT_CONFIGURED`** (không dùng PIN mặc định cứng). Nếu người dùng đổi PIN trên Cloud lúc gateway chưa kết nối, gateway còn dùng PIN đã áp dụng gần nhất. Khi demo đổi PIN, hãy kiểm gateway đã nhận config rồi thử PIN mới. Mã được nhập trong giao diện portal chỉ phục vụ việc gửi lệnh từ trình duyệt; thao tác nhập ở đó không đổi PIN đã cấp trong gateway.

Trình duyệt tạo header `X-Local-Token` bằng 16 ký tự hex đầu của `SHA256(rescue_pin + scope_id)` (với `scope_id = "status"` cho `GET /local/status`, và `scope_id = device_id` cho `POST /local/command`). `TokenVerifier` **chỉ** xác thực bằng `rescue_pin` của System (so sánh constant-time, không còn đường fallback dùng mã MQTT). Cả `GET /local/status` và `POST /local/command` đều bắt buộc có `X-Local-Token` hợp lệ; chỉ `GET /local/ping` mở không cần token để kiểm tra kết nối và lấy danh bạ hàng xóm cơ bản. Sau khi kiểm token, `LanServer::handle_command()` mới tìm driver cục bộ, kiểm thiết bị là actuator, gọi driver, ghi action log vào `OfflineQueue` và trả `reported` từ thiết bị. Có thể đọc ca lỗi theo từng bước: **401** khi thiếu hoặc sai token, **403** khi gateway chưa được cấu hình PIN từ System, **429** khi bị khóa rate limit, **404** khi thiết bị không có trên gateway đang gọi, **422** khi yêu cầu điều khiển cảm biến. Vì portal dùng HTTP nội bộ và token ổn định theo đầu vào, phạm vi bảo vệ phụ thuộc vào mạng LAN và việc bảo mật PIN. Rate limit giảm thử sai lặp lại, còn tính bí mật của đường truyền cần cơ chế riêng.

Ghi chú `QA_HARDENING_CHANGELOG_REPORT.md` và bản hardening `#76` giải thích cơ chế rate limit 2 tầng hiện tại trong `LanServer`: (1) **theo từng IP** (tối đa `MAX_TRACKED_IPS = 4` slot quản lý theo LRU, sai 5 lần trong cửa sổ 60 giây sẽ khóa IP đó 60 giây) để tránh một thiết bị nhập sai làm khóa oan chủ nhà ở máy khác; kết hợp (2) **ngưỡng khóa toàn cục** (`MAX_GLOBAL_FAILED_ATTEMPTS = 15` lần sai trong 60 giây sẽ khóa toàn bộ xác thực trong 60 giây) để chặn tấn công dò PIN bằng cách giả mạo hoặc xoay nhiều IP. Đo thời gian dùng hiệu số có dấu `(int32_t)(lockout_until_ms - now_ms) > 0` để an toàn khi bộ đếm `millis()` quay vòng sau ~49,7 ngày.

### Nhìn trạng thái nào khi đang cứu hộ?

Trang portal cho biết thiết bị, gateway hàng xóm nếu còn LAN, và số **log chờ đồng bộ** trong hàng đợi lịch sử. Con số này lấy từ `offline_queue.jsonl` qua `/local/status`. Cảnh báo thông báo Edge dùng hàng đợi LittleFS khác. Nếu cần báo ngay tại nhà thì thiết kế luật Edge có hành động như bật còi buzzer. Nếu chỉ bật thông báo, ESP32 ghi cảnh báo để gửi bù. Khi broker vẫn báo được LWT tới backend, chủ nhà có thể nhận tin gateway mất kết nối từ Cloud trong lúc cảnh báo Edge vẫn chờ trên ESP32. Xem [bài Thông báo](notifications-flow.md) để theo chi tiết hai nguồn sự kiện.

## Gửi bù về Cloud sau khi MQTT trở lại

### Vì sao phải ghi LittleFS, và giờ trong log lấy ở đâu?

RAM mất dữ liệu khi ESP32 khởi động lại. Firmware ghi nhật ký đo và thao tác vào `/offline_queue.jsonl` trên LittleFS. **JSON Lines** lưu mỗi bản ghi một dòng nên có thể nối thêm và đọc theo lô. Mỗi bản ghi có `boot_session_id` dạng UUID v4, `seq` và `offset_ms` tính từ lúc boot. Đây là danh tính của **bản ghi log trên flash**, tách với `boot` và `seq` của datagram UDP trong RAM. Trước khi ghi một mẫu telemetry offline xuống flash, `main.cpp` cho đi qua bộ lọc **Deadband + Heartbeat** (`OfflineTelemetryFilter` trong `offline_telemetry_filter.h`): đối chiếu với mẫu đã ghi thành công gần nhất (baseline) của thiết bị đó — chỉ ghi `RECORD_EVENT` nếu có metric số lệch đạt ngưỡng deadband (nhiệt độ `0,5 °C`, độ ẩm `2,0 %`, `gas_ppm` `20,0`, `gas_adc` `20,0`, `light_lux` `50,0`, `light_adc` `200,0`, mặc định `1,0`), hoặc metric rời rạc/chuỗi thay đổi, hoặc luật vừa đổi trạng thái ngưỡng (`force_event`). Nếu giá trị giữ ổn định suốt 5 phút (`300.000 ms`), bộ lọc phát một bản ghi **heartbeat** gắn `"hb":1`; ngược lại bỏ qua (`SKIP`). Cách này vẫn bắt được độ trôi chậm nhưng giảm mạnh lượng ghi flash; bộ lọc được `reset()` khi MQTT kết nối lại. Hàng đợi có giới hạn 400 bản ghi và tỉa bớt theo phân tầng khi đầy. Số giờ dữ liệu giữ được phụ thuộc tần suất biến động, số thiết bị và dung lượng trống.

Khi đã có mốc giờ thực, firmware ước tính thời điểm boot của phiên đang chạy bằng **giờ hiện tại trừ uptime**, rồi cộng offset của bản ghi. Ví dụ bây giờ 14:10, ESP32 chạy được 10 phút, bản ghi có offset 3 phút thì thời điểm xấp xỉ 14:03. Với phiên boot cũ, code dùng thời điểm hiện tại trừ offset lớn nhất trong chunk để ước tính mốc boot. Sau một lần mất điện giữa chừng, giờ tuyệt đối của phiên cũ vì thế có thể lệch. Cảnh báo Edge ở bài [Thông báo](notifications-flow.md) dùng đường riêng: nếu thiếu mốc tin cậy, giờ xảy ra có thể để trống, còn giờ backend nhận luôn có.

### Bài toán dung lượng flash từng làm nhóm phải đổi thông số

ESP32 có tổng flash, còn **phần cho LittleFS** được chia theo bảng phân vùng. Trong `firmware/partitions.csv`, vùng đặt tên `spiffs` có `0x02F000` byte, tức 188 KiB. Tên phân vùng trong bảng vẫn dùng lâu đời dù code dùng LittleFS. Khi cần cắt đầu file, triển khai đọc từng dòng từ file chính, bỏ phần cũ và chép phần còn lại sang file tạm. Có lúc cả hai file tạm thời cùng tồn tại. Vì vậy, tính dung lượng chỉ dựa vào kích thước file log đang chạy sẽ thiếu phần trống để cắt tỉa.

Ghi chú E03 cũ từng nói 1.000 dòng và tỉa FIFO đơn thuần. Bản hiện tại giới hạn **400 dòng** (`MAX_QUEUE_RECORDS = 400`), mỗi lần đầy dọn mục tiêu **50 dòng** (`TRIM_BATCH_SIZE = 50`) bằng cơ chế **cắt tỉa phân tầng (`evict_for_space`) kết hợp khóa tiền tố (`locked_prefix`)**. Trước hết, các dòng ở đầu hàng đợi đang nằm trong chunk chờ `SYNC_ACK` được `BulkSyncEngine` khóa qua `set_locked_prefix()` để quá trình dọn chỗ không bao giờ xóa nhầm vùng đang đồng bộ dở. Từ sau `locked_prefix`, `compute_eviction_plan()` ưu tiên xóa theo 4 bậc: (1a) bản ghi heartbeat `"hb":1` của thiết bị có > 1 mẫu telemetry → (1b) heartbeat còn lại → (2a) telemetry biến động của thiết bị có > 1 mẫu (giữ lại mẫu cuối của cảm biến mất tín hiệu) → (2b) telemetry biến động còn lại. Nếu đã dọn được ít nhất 1 telemetry, hệ thống **tuyệt đối không xóa `action`**. Chỉ khi vùng mở khóa toàn là `action`: nếu bản ghi mới là telemetry thì từ chối ghi mới (`dropped_telemetry++`) để bảo vệ lịch sử bật/tắt; chỉ cắt `action` cũ nhất khi bản ghi mới cũng là `action`. Còn hàm `trim_oldest()` được `ArduinoSyncIo::remove_lines()` dùng sau khi nhận `SYNC_ACK` để xóa đúng phần đầu đã gửi bù thành công và cập nhật lại `locked_prefix`. Firmware luôn kiểm kết quả ghi và kích thước file `.tmp` sau khi đóng trước khi đổi tên đè file chính; nếu lỗi thì xóa file tạm để giữ nguyên file gốc.

Ví dụ có hai cảm biến, nhưng nhờ bộ lọc deadband (chỉ ghi khi biến động vượt ngưỡng hoặc heartbeat 5 phút), một phòng ổn định chỉ tốn khoảng 24 dòng/giờ cho telemetry thay vì hàng trăm dòng, nhường chỗ cho các sự kiện thay đổi thực sự và `action` log. Dù vậy, sau khi tỉa, số dòng thực tế dao động theo mức độ biến động của cảm biến và thao tác người dùng, nên không nên hứa giữ được một số giờ cố định chỉ dựa vào con số 400. Xem `note_firmware/E03_offline_queue_notes.md`, `offline_queue.h`, `offline_queue.cpp` và `offline_telemetry_filter.h`.

### Gửi chunk, đợi ACK và xử lý khi ACK mất

1. Khi MQTT chuyển từ mất kết nối sang kết nối, `main.cpp` reset `OfflineTelemetryFilter` và gọi `BulkSyncEngine::on_connected()`. Engine đọc trước tối đa `max_lines = 100` dòng và gom tối đa `max_bytes = 6500` byte (vừa vặn trong buffer MQTT `16384` byte), tách theo từng `boot_session_id` (chỉ gửi nếu đã có giờ NTP `now_epoch_ms() > 0`, nếu chưa thì chờ tối đa `time_wait_ms * 12` ~60 giây rồi tạm nghỉ).
2. Trước khi gửi chunk trên `v1/controllers/{mac}/sync`, engine khóa số dòng đang gửi qua `io_.set_locked_prefix(pending_.lines_consumed)` và chuyển sang `WAITING_ACK` (timeout 10 giây, tối đa 3 lần thử trước khi backoff 60 giây). `EdgeSyncServiceImpl` kiểm tra hợp lệ chunk (`<= 100` dòng, `bootStartedAt` hợp lệ, thiết bị thuộc controller, `offsetMs >= 0` và `recordInstant <= now + 300s`), lưu log chống trùng, cập nhật Device Shadow (`updateDeviceShadowsFromSyncedLogs` hợp nhất `reported`/`desired` mới nhất), và nếu có `ActionLog` đồng bộ thì tự động gọi `EnergyService.calculateDailyEnergyForDeviceAndDate()` để tính bù điện năng cho ngày có log offline. `MqttSyncEventListener` chỉ phát `SYNC_ACK` (QoS 1, `retain = false`) sau khi transaction DB commit thành công.
3. ACK mang `boot_session_id` và `chunk_seq` để ESP32 khớp với lượt đang chờ. Khi nhận ACK khớp, firmware gọi `remove_queue_lines()` (`trim_oldest`), mở khóa `set_locked_prefix(0)` và tiến tới chunk tiếp theo. Nếu backend trả ACK `REJECTED` (VD `CHUNK_TOO_LARGE` hoặc `BOOT_STARTED_AT_INVALID`), firmware ghi lý do rồi bỏ chunk đó để hàng đợi không bị kẹt. Khi chờ quá hạn hoặc mất MQTT, firmware mở khóa `locked_prefix` và giữ nguyên dữ liệu trên flash để thử lại.
4. Nếu backend đã lưu mà ACK mất trên đường về, ESP32 gửi lại. Trong từng bảng log, cặp `(boot_session_id, seq)` giúp DB nhận ra cùng bản ghi đã có. Lần đầu có thể báo `accepted=6`; lần sau báo `accepted=0, duplicates=6`. Cloud tiến được mà số dòng lịch sử vừa lưu vẫn là 6.

**MQTT PUBACK và SYNC_ACK trả lời hai câu hỏi khác nhau.** PUBACK của MQTT QoS 1 xác nhận ở tầng giao thức MQTT giữa bên gửi và bên nhận bản tin của chặng đó. SYNC_ACK xác nhận ứng dụng backend đã xử lý chunk và cho biết kết quả. Firmware gọi `PubSubClient.publish(...)` để gửi chunk và dùng SYNC_ACK để quyết định xóa dữ liệu trên flash. Cơ chế retry và chống trùng giải quyết tình huống giao lại dữ liệu. Hàng đợi giới hạn, chunk bị từ chối và độ chính xác thời gian là các giới hạn cần trình bày khi bảo vệ. [Đặc tả MQTT 3.1.1, mục 3.4](https://docs.oasis-open.org/mqtt/mqtt/v3.1.1/os/mqtt-v3.1.1-os.html)

## Nối lại mạng và hòa giải trạng thái

### Một lần BIRTH mở nhiều việc, mỗi việc có bảo đảm riêng

Khi ESP32 trở lại, BIRTH cho backend biết gateway đã nối lại. Backend cập nhật trạng thái, có thể tạo thông báo online, phát lại cấu hình và gọi hòa giải lệnh chờ. Firmware cũng phát hiện cạnh MQTT kết nối để bắt đầu gửi log và xử lý hàng đợi cảnh báo. Cần phân biệt các việc này khi đọc demo.

| Việc | Dữ liệu đi theo chiều nào | Điều quan sát được |
| --- | --- | --- |
| Khôi phục cấu hình | Backend → gateway | `configVersion`, `rulesVersion`, `CONFIG_ACK` và log áp dụng. |
| Gửi bù lịch sử | Gateway → backend | Số log được lưu, số trùng và `SYNC_ACK`. |
| Gửi bù thông báo | Gateway → backend | `ALERT_SYNC`, `ALERT_ACK`, giờ xảy ra và giờ máy chủ nhận. |
| Hòa giải trạng thái chấp hành | Backend có thể gửi lệnh xuống thiết bị | So `desired` với `reported`, sau đó quan sát phản hồi từ thiết bị. |
| Thông báo gateway online | Backend ghi hộp thư, worker có thể gửi bot | Một tin từ Cloud khi trạng thái gateway đổi sang online. |

Chunk log đi lên và ACK đi xuống dùng chung topic MQTT sync. Broker có thể đưa ACK backend vừa phát trở lại listener của chính backend. Service nhận log kiểm có mảng `logs` trước khi xử lý. Listener nhận cảnh báo chỉ nhận `ALERT_SYNC`. Firmware cũng chọn nhánh theo dạng ACK cần chờ. Vì vậy khi debug một bản tin “dội lại”, hãy xem cấu trúc JSON và listener nào đang đọc, thay vì đếm số message trên topic rồi kết luận log bị ghi hai lần.

### Phát lại lệnh khác gì với ghi bù nhật ký?

Giả sử 20:00 người dùng bấm bật thiết bị trên web khi gateway đang offline. Backend có thể lưu `desired=ON` và trả `OFFLINE_PENDING`. Lúc đó relay chưa được xác nhận bật. Sau đó chủ nhà dùng portal điều khiển trực tiếp, làm trạng thái thực tế thay đổi. Khi BIRTH tới, `reconcilePendingCommandsOnBirth()` tìm actuator đang hoạt động và có `desired` khác `reported`, rồi có thể phát lại desired. Đoạn này **chưa kiểm tra tuổi của lệnh chờ**. Một lệnh bật máy bơm đã cũ vẫn cần được xem là có thể gửi lại nếu điều kiện trên còn đúng. Đây là ca `ST-SAFE-02` trong `QA_CHAIR_SYSTEM_TEST_AND_TRAPS_LE_HOANG.md`. Hạn lệnh hoặc xác nhận lại là phương án thiết kế nếu nghiệp vụ đòi hỏi lệnh tức thời.

Nhật ký ghi bù trả lời **trước đó đã có thao tác gì**. Việc ghi lại một log cũ chủ yếu ảnh hưởng lịch sử và số liệu. Lệnh gửi bù trả lời **bây giờ có nên thay đổi phần cứng không**. Hai việc cần tiêu chí khác nhau. Trong đoạn hòa giải hiện tại còn có lời gọi ghi action nếu payload đổi trạng thái, nên khi bảo vệ hãy dùng thêm `reported` hoặc quan sát relay để xác nhận tác động vật lý, thay vì chỉ nhìn action log hoặc dòng log phát lệnh.

### LWT ảnh hưởng điện năng đến đâu?

Ví dụ đèn bật lúc 20:00, gateway mất kết nối lúc 20:10 và lịch sử thiếu OFF. Công cụ tính runtime nhận `isOnline` và `lastActive`. Khi gateway đang offline và có mốc cuối, code có thể chặn đoạn ON còn mở tại mốc đó. Ghi chú hardening cho thấy từng có lệch giữa truy vấn live và job chốt điện ban đêm; hiện job cũng truyền thông tin online và mốc cuối vào cùng bộ tính. Quy tắc này hữu ích khi mất nguồn làm thiết bị thực sự dừng, nhưng gateway có thể chỉ đứt MQTT trong khi tải vẫn còn điện. Sau reconnect, trạng thái online hiện tại cũng không biểu diễn lại đầy đủ khoảng đã mất kết nối. Vì vậy báo cáo điện năng là kết quả suy ra theo log và trạng thái có sẵn. Xem `HOANG_DEFENSE_CORE_TRADEOFFS.md` và `ActionLogRuntimeCalculator.java`.

### Tình huống chẩn đoán từ ghi chú QA

| Triệu chứng | Kiểm tra theo thứ tự |
| --- | --- |
| Web đã lưu luật, rút mạng thì luật không chạy | Xác nhận bản luật đã nạp vào gateway giữ actuator. Kiểm MQTT đã mất thật, số đo có tới, điều kiện có cạnh lên và cooldown đã hết. |
| Mở portal A thấy tên B nhưng bấm B lỗi | PING đã đưa địa chỉ vào danh bạ. Kiểm trình duyệt còn đường HTTP tới B, IP hiện tại, token/PIN của B và thiết bị đích có nằm trên B. |
| Đang cắt hàng đợi thì hết flash | Tính cả file chính, file tạm và các dữ liệu dùng chung phân vùng. Tìm log lỗi ghi hoặc đổi tên, xem số dòng chờ thay đổi thế nào. |
| Có log bù nhưng không thấy cảnh báo | Log và `AlertQueue` tách nhau. Kiểm tùy chọn thông báo, dung lượng hàng cảnh báo, ACK và phạm vi của gateway/luật trên backend. |
| Relay đổi trạng thái sau khi có mạng | Đối chiếu log LAN/Edge, thời điểm nhận BIRTH, trạng thái desired/reported và version cấu hình. Phân biệt điều khiển thực từ phát lại với thay đổi tạm khi dựng lại driver. |

## Demo offline và câu hỏi bảo vệ

**Kịch bản hai phòng.** Chuẩn bị A có cảm biến, B có relay và xác nhận B đã nhận đúng luật `syncToEdge`. Giữ Wi‑Fi và điện của hai gateway, ngắt đường tới broker. Ghi nhận số đo ở A dưới ngưỡng rồi đưa lên trên ngưỡng để tạo cạnh lên; quan sát `tx_ok` ở A, `rx_ok` ở B và relay của B. Sau đó nối lại MQTT và quan sát log gửi bù. Nếu cần minh họa việc mất ACK, kịch bản trong `docs/demo/02-demo-offline-sync-B06-E04.md` dùng giả lập cho tình huống đó và có kết quả `duplicates` để đối chiếu. Muốn demo SoftAP, thực hiện ở lượt riêng vì đường UDP liên phòng cần LAN chung.

**Đường đọc mã theo thứ tự.** Bắt đầu ở `firmware/src/main.cpp` với hàm đọc cảm biến và callback `on_lan_reading()`. Đọc tiếp `lan/lan_sensor_bus.cpp`, `lan/lan_packet.h` và `lan/replay_guard.h` để biết gói đi và chống phát lại thế nào. Sang `rule_engine/rule_engine.cpp` và `rule_set.h` để theo số đo đến driver. Với cổng cứu hộ, đọc `lan_control/lan_server.cpp`, `lan_control/token_verifier.cpp` và `frontend/src/utils/offlineRescue.ts`. Với dữ liệu gửi bù, đọc `offline/offline_queue.cpp`, `offline/offline_telemetry_filter.h`, `sync/bulk_sync_engine.h`, `sync/bulk_sync_logic.h`, rồi đối chiếu `MqttSyncEventListener.java` và `EdgeSyncServiceImpl.java` trong backend.

### Câu 1. Vì sao UDP phù hợp dù có thể mất gói?

Một lần phát có thể tới nhiều gateway dù A chưa biết IP riêng của từng gateway. TEL là số đo lặp, nên lần đo mới thường có giá trị sử dụng hơn việc chờ truyền lại lần cũ. Khi một lần vượt ngưỡng chỉ xuất hiện trong bản tin bị mất, luật có thể không quan sát được lần vượt đó. Nhật ký lịch sử có yêu cầu khác nên dùng hàng đợi và ACK của ứng dụng.

### Câu 2. Mất Internet rồi vì sao hai ESP32 vẫn thấy nhau?

Internet là đường đi ra mạng ngoài. Gói A gửi cho B dùng broadcast ở mạng nội bộ. Nếu router vẫn hoạt động, hai ESP32 còn ở cùng miền broadcast và có cùng khóa LAN, B vẫn nhận được TEL. Muốn thấy Edge thực thi, phải xác nhận MQTT của B thực sự mất; broker trong LAN có thể vẫn hoạt động khi rút WAN.

### Câu 3. Tại sao B giữ luật khi cảm biến ở A?

Thiết bị hành động nối vật lý với B. B có driver và có thể điều khiển quạt ngay tại chỗ. A chỉ cần cung cấp số đo. Với luật chỉ thông báo, backend chọn gateway chứa cảm biến của điều kiện đầu tiên làm nơi giữ luật.

### Câu 4. Vì sao cần cả HMAC và seq?

HMAC kiểm tính xác thực của nội dung bằng khóa chung. Seq cùng định danh boot giúp bên nhận loại gói cũ hoặc lặp trong phạm vi trạng thái đã nhớ. Cùng một gói có thể giữ tag đúng khi bị nhận lại. Hai cơ chế kiểm tra hai tính chất khác nhau.

### Câu 5. Đã đọc được ACK MQTT, sao còn phải chờ ACK backend?

Broker giao nhận bản tin và ứng dụng lưu DB là hai bước khác nhau. Firmware chỉ tiến hàng đợi khi nhận kết quả xử lý chunk từ backend. Nếu DB đã lưu nhưng ACK ứng dụng mất, bản ghi có cùng boot session và seq sẽ được nhận diện là trùng ở lần gửi lại.

### Câu 6. Tại sao có portal riêng khi web Cloud cũng có nút cứu hộ?

Nút cứu hộ chỉ là một lối dẫn tới portal nếu trình duyệt đã tải được web. Khi vừa mở máy và không tới được Cloud, vẫn có thể mở portal thẳng qua IP, mDNS hoặc qua SoftAP. Portal tải từ ESP32 và dùng quyền điều khiển đã cấp trước cho gateway.

### Câu 7. Đổi PIN trên Cloud mà ESP32 offline thì dùng PIN nào?

Gateway kiểm bằng `rescue_pin` cấp **System** đang giữ trên `/config.json` ở thời điểm nhận lệnh (không có PIN mặc định cứng; nếu chưa nhận PIN nào thì trả 403 `RESCUE_PIN_NOT_CONFIGURED`). Máy chủ lưu thay đổi trên System trước và phát `ControllerConfigChangedEvent` để đẩy cấu hình xuống toàn bộ gateway đang hoạt động trong System. Trước lúc gateway áp dụng bản mới, PIN đang có trên gateway vẫn quyết định quyền điều khiển cục bộ.

### Câu 8. Vì sao còn Wi‑Fi mà portal thấy gateway B nhưng không chạy được luật của B?

PING xác nhận thông tin hiện diện cho danh bạ. Luật cần đúng TEL, đúng device và metric, dữ liệu còn hạn, bản luật đã nạp và đủ điều kiện chạy. Tách đường phát hiện gateway với đường dữ liệu giúp xác định cần đọc log ở đâu.

### Câu 9. Nếu chờ nối mạng cả tiếng, log và cảnh báo còn giữ đủ không?

Hàng log chứa tối đa 400 dòng nhưng có **bộ lọc Deadband + Heartbeat** (chỉ ghi khi đổi vượt ngưỡng hoặc mỗi 5 phút) nên tránh được phần lớn bản ghi trùng lặp khi môi trường ổn định; khi đầy sẽ **cắt tỉa phân tầng** (ưu tiên xóa heartbeat rồi mới tới telemetry, bảo vệ action log và vùng đang khóa chờ ACK). Hàng cảnh báo (`AlertQueue`) chứa tối đa 24 mục và có thể từ chối mục mới khi đầy. Khả năng giữ dữ liệu phụ thuộc tốc độ biến động thực tế và chỗ trống. Muốn cảnh báo tại chỗ ngay thì dùng hành động cục bộ đã cấu hình, ví dụ bật còi.

### Câu 10. Sau khi có mạng, tại sao relay có thể đổi dù người dùng vừa điều khiển bằng portal?

Backend có nhánh so desired với reported khi nhận BIRTH và có thể gửi lệnh theo desired đang lưu. Firmware cũng có thể nạp lại cấu hình và dựng driver. Đối chiếu phản hồi MQTT, lệnh chờ, log portal và thời điểm áp dụng cấu hình để phân biệt tác động của hai đường này.

### Câu 11. Có thể dùng LWT làm mốc tính chính xác lúc thiết bị tắt không?

LWT phản ánh thời điểm broker nhận ra phiên MQTT kết thúc bất thường và thời điểm backend tiếp nhận. Nếu chỉ đứt mạng, tải có thể tiếp tục chạy. Hệ thống dùng mốc cuối để giới hạn đoạn ON đang mở trong một số trường hợp, còn muốn biết chính xác cần bằng chứng về trạng thái tải.
