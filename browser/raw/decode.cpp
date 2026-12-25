// A single LibRaw instance per file. The worker drops the module after encoding
// the result so a large WebAssembly heap need not stay around while editing.
#include <libraw/libraw.h>
#include <emscripten/emscripten.h>
#include <memory>

extern "C" EMSCRIPTEN_KEEPALIVE
unsigned char *decode(void *input, unsigned length, unsigned *info, bool smallDevice) {
    try {
        auto raw = std::make_unique<LibRaw>();
        auto &d = raw->imgdata;
        d.rawparams.max_raw_memory_mb = 512;
        if (raw->open_buffer(input, length)) return nullptr;
        auto &s = d.sizes;
        const unsigned pixels = unsigned(s.raw_width) * s.raw_height;
        if (!pixels || pixels > 100000000 || d.idata.colors != 3) return nullptr;
        d.params.half_size = pixels > (smallDevice ? 24000000 : 50000000);
        d.params.use_camera_wb = 1;
        d.params.user_qual = 0;
        info[3] = d.idata.dng_version ? s.flip & 7 : 0;
        if (d.idata.dng_version) d.params.user_flip = 0;
        if (raw->unpack() || raw->dcraw_process()) return nullptr;
        auto &op = d.color.dng_levels.rawopcodes[2];
        if (op.data && op.len && op.len <= 1048576) {
            // DNG lens coordinates refer to the unrotated sensor.
            memcpy(info + 4, op.data, op.len);
            info[2] = op.len;
        } else info[2] = 0;
        int error = 0;
        auto image = raw->dcraw_make_mem_image(&error);
        if (!image || error || image->colors != 3 || image->bits != 8 ||
            image->data_size != 3u * image->width * image->height) return nullptr;
        info[0] = image->width;
        info[1] = image->height;
        return image->data;
    } catch (...) { return nullptr; }
}
