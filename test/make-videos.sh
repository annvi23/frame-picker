#!/bin/bash
# 產生測試影片：畫面上方 12 個黑白方塊以二進位寫出影格編號，用來核對截到的是哪一格
cd "$1" || exit 1
src() { echo "color=c=0x3070b0:s=1280x720:r=$1:d=$2,geq=lum='if(lt(Y,96),if(mod(floor(N/pow(2,floor(X/106.67))),2),235,16),lum(X,Y))':cb='if(lt(Y,48),128,cb(X,Y))':cr='if(lt(Y,48),128,cr(X,Y))'"; }
mk() { ffmpeg -v error -y -f lavfi -i "$(src "$2" 8)" -f lavfi -i "sine=440:d=8" "${@:3}" -shortest "$1"; }
mk h264_2997.mp4 30000/1001 -c:v libx264 -bf 3 -pix_fmt yuv420p -c:a aac &
mk h264_25.mov 25 -c:v libx264 -g 250 -pix_fmt yuv420p -c:a aac &
mk hevc_60.mp4 60 -c:v libx265 -x265-params log-level=error -tag:v hvc1 -pix_fmt yuv420p10le -c:a aac &
mk prores_23976.mov 24000/1001 -c:v prores_ks -pix_fmt yuv422p10le -c:a pcm_s16le &
wait
