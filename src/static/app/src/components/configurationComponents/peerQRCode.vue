<script>
import QRCode from "qrcode";
import LocaleText from "@/components/text/localeText.vue";
import {fetchGet} from "@/utilities/fetch.js";
import {DashboardConfigurationStore} from "@/stores/DashboardConfigurationStore.js";
import {amneziaVpnExportSupported, buildAmneziaVpnExport} from "@/utilities/amneziaExport.js";
export default {
	name: "peerQRCode",
	components: {LocaleText},
	props: {
		selectedPeer: Object
	},
	setup(){
		const dashboardStore = DashboardConfigurationStore();
		return {dashboardStore}
	},
	data(){
		return{
			loading: true,
			awgVpnFrames: [],
			awgVpnUrl: ""
		}
	},
	mounted() {
		fetchGet("/api/downloadPeer/"+this.$route.params.id, {
			id: this.selectedPeer.id
		}, async (res) => {
			this.loading = false;
			if (res.status){
				let data = ""
				if (this.selectedPeer.configuration.Protocol === "awg" && amneziaVpnExportSupported()){
					try{
						const awgVpnExport = await buildAmneziaVpnExport(res.data.file, this.selectedPeer.name);
						this.awgVpnFrames = awgVpnExport.frames;
						this.awgVpnUrl = awgVpnExport.vpnUrl;
						await this.$nextTick();
						this.$refs.awgVpnCanvas.forEach((canvas, index) => {
							QRCode.toCanvas(canvas, this.awgVpnFrames[index], (error) => {
								if (error) console.error(error)
							})
						})
					}catch (e){
						console.error("AmneziaVPN QR export failed:", e)
					}
				}
				data = res.data.file
				QRCode.toCanvas(document.querySelector("#qrcode"), data,  (error) => {
					if (error) console.error(error)
				})
			}else{
				this.dashboardStore.newMessage("Server", res.message, "danger")
			}
		})
	}
}
</script>

<template>
	<div class="peerSettingContainer w-100 h-100 position-absolute top-0 start-0">
		<div class="container d-flex h-100 w-100">
			<div class="m-auto modal-dialog-centered dashboardModal justify-content-center">
				<div class="card rounded-3 shadow">
					<div class="card-header bg-transparent d-flex align-items-center gap-2 border-0 p-4 pb-0">
						<h4 class="mb-0">
							<LocaleText t="QR Code"></LocaleText>
						</h4>
						<button type="button" class="btn-close ms-auto" @click="this.$emit('close')"></button>
					</div>
					<div class="card-body p-4">
						<div class="d-flex gap-2 flex-column">
							<div class="d-flex flex-column gap-2 align-items-center">
								<canvas id="qrcode"
										style="width: 200px !important; height: 200px !important;"
										class="rounded-3 shadow animate__animated animate__fadeIn animate__faster qrcode"
										:class="{'d-none': loading}"></canvas>
								<LocaleText t="Scan with WireGuard App" class="text-muted" v-if='this.selectedPeer.configuration.Protocol === "wg"'></LocaleText>
								<LocaleText t="Scan with AmneziaWG App" class="text-muted" v-if='this.selectedPeer.configuration.Protocol === "awg"'></LocaleText>
							</div>
							<div v-if="this.awgVpnFrames.length > 0" class="d-flex flex-column gap-2 align-items-center">
								<template v-for="(frame, index) in this.awgVpnFrames" :key="index">
									<canvas ref="awgVpnCanvas" class="rounded-3 shadow animate__animated animate__fadeIn animate__faster  qrcode"
											:class="{'d-none': loading}"></canvas>
									<small class="text-muted" v-if="this.awgVpnFrames.length > 1">
										{{ index + 1 }} / {{ this.awgVpnFrames.length }}
									</small>
								</template>
								<LocaleText t="Scan with AmneziaVPN App" class="text-muted" v-if="this.awgVpnFrames.length === 1"></LocaleText>
								<LocaleText t="Scan all QR codes with AmneziaVPN App" class="text-muted" v-else></LocaleText>
								<div class="w-100">
									<small class="text-muted">
										<LocaleText t="Or paste this link into AmneziaVPN App"></LocaleText>
									</small>
									<input class="form-control form-control-sm rounded-3" type="text" readonly
										   :value="this.awgVpnUrl" @focus="$event.target.select()">
								</div>
							</div>
							<div class="spinner-border m-auto" role="status" v-if="loading">
								<span class="visually-hidden">Loading...</span>
							</div>
						</div>
					</div>
				</div>
			</div>
		</div>
	</div>
</template>

<style scoped>
@media screen and (max-width: 768px) {
	.qrcode{
		width: 100% !important;
		height: auto !important;
		aspect-ratio: 1/1;
	}
}

.qrcode{
	width: 200px !important;
	height: 200px !important;
}
</style>